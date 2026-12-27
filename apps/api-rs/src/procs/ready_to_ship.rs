//! `shipments.readyToShip` (`listReadyToShip`, services/ready-to-ship.service.ts): Shipments ›
//! To book, one row per open parcel (an order shipping whole is one row), with "Part 2 of 2",
//! the latest earlier part's label date, the row's items and why it still waits
//! (`linesAvailability` from part_shipping.rs, core `waitingFor`). SQL as Drizzle renders it.
use super::part_shipping::{lines_availability, Ask, Avail};
use super::{cell, db_err, query_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};
use std::collections::HashSet;

const SEARCH_MAX: usize = 200;
const PAGE_SIZE_MAX: i64 = 100;

const FROM: &str = r#"from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "fulfillment_order" "open_parcel" on ("open_parcel"."order_id" = "order"."id" and "open_parcel"."status" in ('open', 'on_hold') and "open_parcel"."held_at" is null and exists (select 1 from "fulfillment_order_line" fol where fol.fulfillment_order_id = "open_parcel"."id" and fol.quantity > fol.fulfilled_quantity))"#;
const READY: &str = r#"("order"."payment_status" in ('paid', 'partially_paid') and "order"."fulfillment_status" in ('unfulfilled', 'partially_fulfilled') and "order"."status" != 'cancelled' and exists (select 1 from "order_line" l where l.order_id = "order"."id" and l.requires_shipping and not l.gift_card) and not exists (select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."held_at" is not null and "fulfillment_order"."status" in ('open', 'on_hold')) and not ("order"."tags" && array['hold', 'on-hold']::text[]))"#;

/// `orderNumberIn`: "1042" or "#1042".
fn order_number_in(search: &str) -> Option<i32> {
    let d = search.strip_prefix('#').unwrap_or(search);
    (!d.is_empty() && d.len() <= 9 && d.bytes().all(|b| b.is_ascii_digit())).then(|| d.parse().ok()).flatten()
}

struct Unit {
    key: String,
    order_line_id: String,
    title: String,
    quantity: i64,
    preorder: bool,
    weight: Option<i64>,
}

/// `waitingFor(lines, quantities)`.
fn waiting_for(avail: &[&Avail], qty: &[i64]) -> V {
    let short: Vec<&&Avail> = avail.iter().enumerate().filter(|(i, a)| a.in_stock < qty.get(*i).copied().unwrap_or(0)).map(|(_, a)| a).collect();
    if short.is_empty() {
        return V::Null;
    }
    let latest = |dates: Vec<Option<String>>| -> V {
        if dates.iter().any(Option::is_none) {
            return V::Null;
        }
        let mut d: Vec<String> = dates.into_iter().flatten().collect();
        d.sort();
        d.pop().map(V::S).unwrap_or(V::Null)
    };
    let pre: Vec<&&&Avail> = short.iter().filter(|a| a.preorder.is_some()).collect();
    if !pre.is_empty() {
        return V::obj().set("kind", "preorder").set("on", latest(pre.iter().map(|a| a.preorder.clone().flatten()).collect())).build();
    }
    V::obj().set("kind", "stock").set("on", latest(short.iter().map(|a| a.restock_on.clone()).collect())).build()
}

pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, i64::MAX / 2)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(25);
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let mut s = super::order_where::Sql::default();
    let mut w = READY.to_string();
    if let Some(q) = &search {
        let like = format!("%{q}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like.clone()), s.p(like));
        let num = match order_number_in(q) {
            Some(n) => format!(r#" or "order"."number" = {}"#, s.p(n)),
            None => String::new(),
        };
        w = format!(r#"({w} and ("order"."email" ilike {a} or "address"."name" ilike {b} or "address"."pincode" ilike {c}{num}))"#);
    }
    // rust-api-ok: the count shares the fixed filter and placeholders.
    let total: i64 = ctx.tx.query_one(&format!(r#"select count(*) {FROM} where {w}"#), &s.refs()).await.map_err(db_err)?.get(0);
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    // rust-api-ok: one page (limit) of the fixed To book query.
    let rows = ctx.tx.query(&format!(
        // rust-api-ok: fixed fragments with placeholders; page and offset as TS sends them (the admin pages by number).
        r#"select "order"."id", "open_parcel"."id", "open_parcel"."location_id", "order"."number", "order"."placed_at", "order"."email", "order"."total_paise", coalesce("address"."name", "customer"."name"), "address"."city", "address"."state_code", "address"."pincode" {FROM} where {w} order by "order"."placed_at" desc, "order"."id" desc, "open_parcel"."position" limit {lim} offset {off}"#
    ), &s.refs()).await.map_err(db_err)?;

    let uid = |r: &tokio_postgres::Row, k: usize| r.get::<_, Option<uuid::Uuid>>(k).map(|u| u.to_string());
    let key_of = |r: &tokio_postgres::Row| uid(r, 1).unwrap_or_else(|| uid(r, 0).unwrap_or_default());
    let parcel_ids: Vec<uuid::Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<uuid::Uuid>>(1)).collect();
    let whole_ids: Vec<uuid::Uuid> = rows.iter().filter(|r| r.get::<_, Option<uuid::Uuid>>(1).is_none()).map(|r| r.get(0)).collect();
    let mut units: Vec<Unit> = Vec::new();
    let mut push = |found: Vec<tokio_postgres::Row>| {
        for u in &found {
            let title: Option<String> = u.get(2);
            let t = title.as_deref().map(|t| t.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')).unwrap_or("");
            units.push(Unit {
                key: u.get::<_, uuid::Uuid>(0).to_string(),
                order_line_id: u.get::<_, uuid::Uuid>(1).to_string(),
                title: if t.is_empty() { "—".into() } else { t.to_string() },
                quantity: u.get::<_, i32>(3) as i64,
                preorder: u.get(4),
                weight: u.get::<_, Option<i32>>(5).map(i64::from),
            });
        }
    };
    if !parcel_ids.is_empty() {
        push(query_c(
            ctx,
            r#"select "fulfillment_order_line"."fulfillment_order_id", "order_line"."id", "order_line"."title", ("fulfillment_order_line"."quantity" - "fulfillment_order_line"."fulfilled_quantity")::int, "order_line"."preorder", "variant"."weight_grams" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" left join "variant" on "variant"."id" = "order_line"."variant_id" where ("fulfillment_order_line"."fulfillment_order_id" = any($1) and "fulfillment_order_line"."quantity" > "fulfillment_order_line"."fulfilled_quantity") order by "order_line"."id""#,
            &[&parcel_ids],
        )
        .await?);
    }
    if !whole_ids.is_empty() {
        push(query_c(
            ctx,
            r#"select "order_line"."order_id", "order_line"."id", "order_line"."title", "order_line"."quantity", "order_line"."preorder", "variant"."weight_grams" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" where ("order_line"."order_id" = any($1) and "order_line"."requires_shipping" = true and "order_line"."gift_card" = false) order by "order_line"."id""#,
            &[&whole_ids],
        )
        .await?);
    }
    let mut seen = HashSet::new();
    let order_ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get::<_, uuid::Uuid>(0)).filter(|u| seen.insert(*u)).collect();
    // (id, order id, status) in position order; (parcel id, created at) of live labels.
    let mut parcels: Vec<(String, String, String)> = vec![];
    let mut labels: Vec<(String, DateTime<Utc>)> = vec![];
    if !order_ids.is_empty() {
        for r in query_c(ctx, r#"select "id", "order_id", "status" from "fulfillment_order" where "fulfillment_order"."order_id" = any($1) order by "fulfillment_order"."position""#, &[&order_ids]).await? {
            parcels.push((r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, uuid::Uuid>(1).to_string(), r.get(2)));
        }
        for r in query_c(
            ctx,
            r#"select "fulfillment_order_id", "created_at" from "shipment" where ("shipment"."order_id" = any($1) and "shipment"."status" not in ('cancelled', 'rto') and not ("shipment"."status" = 'lost' and "shipment"."reshipped_at" is not null) and "shipment"."fulfillment_order_id" is not null)"#,
            &[&order_ids],
        )
        .await?
        {
            labels.push((r.get::<_, uuid::Uuid>(0).to_string(), r.get(1)));
        }
    }
    let unit_idx = |r: &tokio_postgres::Row| -> Vec<usize> {
        let k = key_of(r);
        units.iter().enumerate().filter(|(_, u)| u.key == k).map(|(i, _)| i).collect()
    };
    let mut asks = vec![];
    for r in &rows {
        for ix in unit_idx(r) {
            asks.push(Ask { order_line_id: units[ix].order_line_id.clone(), quantity: units[ix].quantity, location_id: uid(r, 2) });
        }
    }
    let availability = lines_availability(ctx, &asks).await?;
    let mut next = 0usize;
    let mut items = Vec::with_capacity(rows.len());
    for r in &rows {
        let own: Vec<&Unit> = unit_idx(r).into_iter().map(|ix| &units[ix]).collect();
        let avail: Vec<&Avail> = own.iter().map(|_| {
            let a = &availability[next];
            next += 1;
            a
        }).collect();
        let order_id = uid(r, 0).unwrap_or_default();
        let parcel = uid(r, 1);
        let live: Vec<&(String, String, String)> = parcels.iter().filter(|p| p.1 == order_id && p.2 != "cancelled").collect();
        let n = parcel.as_ref().and_then(|pid| live.iter().position(|p| &p.0 == pid)).map(|i| i + 1).unwrap_or(0);
        let mut shipped: Vec<(usize, DateTime<Utc>)> = live
            .iter()
            .enumerate()
            .flat_map(|(i, p)| labels.iter().filter(|l| l.0 == p.0).map(move |l| (i + 1, l.1)))
            .filter(|s| s.0 != n)
            .collect();
        shipped.sort_by(|a, b| b.1.cmp(&a.1));
        let weighed: Vec<&&Unit> = own.iter().filter(|u| u.weight.is_some()).collect();
        items.push(
            V::obj()
                .set("id", key_of(r))
                .set("orderId", order_id.clone())
                .set("fulfillmentOrderId", parcel.clone().map(V::S).unwrap_or(V::Null))
                .set("orderNumber", cell(r, 3))
                .set("placedAt", cell(r, 4))
                .set("email", cell(r, 5))
                .set("totalPaise", cell(r, 6))
                .set("customerName", cell(r, 7))
                .set("city", cell(r, 8))
                .set("stateCode", cell(r, 9))
                .set("pincode", cell(r, 10))
                .set("itemsCount", own.iter().map(|u| u.quantity).sum::<i64>())
                .set("isPreorder", own.iter().any(|u| u.preorder))
                .set("weightGrams", if weighed.is_empty() { V::Null } else { V::I(weighed.iter().map(|u| u.quantity * u.weight.unwrap_or(0)).sum()) })
                .set("part", if n > 0 && live.len() > 1 { V::obj().set("n", n as i64).set("of", live.len() as i64).build() } else { V::Null })
                .set("shippedPart", match shipped.first() {
                    Some((sn, at)) if n > 0 => V::obj().set("n", *sn as i64).set("at", V::Date(*at)).build(),
                    _ => V::Null,
                })
                .set("items", V::A(own.iter().map(|u| V::obj().set("title", u.title.clone()).set("quantity", u.quantity).build()).collect()))
                .set("waiting", waiting_for(&avail, &own.iter().map(|u| u.quantity).collect::<Vec<_>>()))
                .build(),
        );
    }
    Ok(V::obj().set("items", V::A(items)).set("total", total).build())
}
