//! Draft orders and abandoned checkouts lists, and the order page's neighbour arrows:
//! `orders.neighbours` (orderNeighbours), `orders.draftTiles`, `orders.listDrafts`
//! (core order/draft-list.ts + seenDraftIds), `orders.listAbandoned` and
//! `orders.abandonedStats` (core cart/abandoned.ts).
//!
//! Raw `sql<>` timestamps (a draft's `invoiceSentAt`) reach TS as the text Postgres sends
//! (Drizzle's postgres-js driver leaves timestamptz unparsed); they are selected `::text` here
//! so the session's DateStyle and TimeZone format them the same way.
use super::input::enum_item;
use super::order_where::{js_date, Sql, CHANNELS, PAYMENT_NOT_FINISHED};
use super::{cell, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use regex::Regex;
use std::sync::OnceLock;

const SEARCH_MAX: usize = 200;

/// An int4 column compared with a number Zod allows past int4: Postgres would refuse it in TS
/// (a 500), so Rust hands it back.
fn int4(n: i64, k: &str) -> R<i32> {
    i32::try_from(n).map_err(|_| super::bad_input(k))
}

fn iso_input(i: &In, k: &str) -> R<Option<DateTime<Utc>>> {
    match i.opt_iso(k)? {
        None => Ok(None),
        Some(s) => js_date(&s).map(Some).ok_or_else(|| super::bad_input(k)),
    }
}

// ---------------------------------------------------------------- neighbours

/// `orders.neighbours`: the order numbers either side (every order, drafts included, as TS).
pub async fn neighbours(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let id = uuid::Uuid::parse_str(&id).map_err(|_| super::bad_input("id"))?;
    let Some(cur) = query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&id]).await? else {
        return Ok(V::obj().set("previous", V::Null).set("next", V::Null).build());
    };
    let n: i32 = cur.get(0);
    let side = |r: Option<tokio_postgres::Row>| match r {
        Some(r) => V::obj().set("id", cell(&r, 0)).set("number", cell(&r, 1)).build(),
        None => V::Null,
    };
    let prev = query_opt_c(ctx, r#"select "id", "number" from "order" where "order"."number" < $1 order by "order"."number" desc limit 1"#, &[&n]).await?;
    let next = query_opt_c(ctx, r#"select "id", "number" from "order" where "order"."number" > $1 order by "order"."number" asc limit 1"#, &[&n]).await?;
    Ok(V::obj().set("previous", side(prev)).set("next", side(next)).build())
}

// ---------------------------------------------------------------- drafts

/// `draftTiles`.
pub async fn draft_tiles(ctx: &Ctx<'_>) -> R<V> {
    let r = query_one_c(
        ctx,
        r#"select count(*), count(*) filter (where "order"."draft_source" = 'checkout')::int, count(*) filter (where not "order"."draft_source" = 'checkout' and exists (select 1 from notification n where n.order_id = "order"."id" and n.template = 'draft_invoice' and n.status = 'sent'))::int, coalesce(sum("total_paise"), 0)::bigint from "order" where ("order"."status" = 'draft' and ("order"."draft_source" is distinct from 'checkout' or "order"."draft_expired_at" is null))"#,
        &[],
    )
    .await?;
    let total: i64 = r.get(0);
    let checkout = r.get::<_, i32>(1) as i64;
    let invoiced = r.get::<_, i32>(2) as i64;
    let value: i64 = r.get(3);
    Ok(V::obj()
        .set("open", total - invoiced - checkout)
        .set("invoiced", invoiced)
        .set("checkout", checkout)
        .set("total", total)
        .set("valuePaise", value)
        .build())
}

/// `parseDraftSearch`: "D12", "#d-12" → 12.
fn parse_draft_search(s: &str) -> Option<i64> {
    static R: OnceLock<Regex> = OnceLock::new();
    let re = R.get_or_init(|| Regex::new(r"(?i)^#?[\s\u{feff}]*d[\s\u{feff}]*-?[\s\u{feff}]*([0-9]{1,9})$").expect("re"));
    let m = re.captures(super::dashboard::js_trim(s))?;
    let n: i64 = m.get(1)?.as_str().parse().ok()?;
    (n > 0).then_some(n)
}

const REFUND_NEEDED: &str = r#"exists (
  select 1 from payment p where p.order_id = "order"."id" and p.refund_needed)"#;
const INVOICE_SENT: &str = r#"exists (
    select 1 from notification n
    where n.order_id = "order"."id" and n.template = 'draft_invoice' and n.status = 'sent')"#;

const DRAFT_COLUMNS: &str = r#""order"."id", "order"."draft_number", "order"."number", "customer"."name", "order"."email", "order"."total_paise", "order"."placed_at", (select coalesce(sum(ol.quantity), 0)::int from "order_line" ol where ol.order_id = "order"."id"), (
        select max(n.created_at) from notification n
        where n.order_id = "order"."id" and n.template = 'draft_invoice' and n.status = 'sent')::text, case when "order"."draft_source" = 'checkout' then 'checkout' else 'staff' end, case when "order"."attribution" ->> 'channel' is null then null
    else jsonb_strip_nulls(jsonb_build_object(
      'channel', "order"."attribution" ->> 'channel', 'source', "order"."attribution" ->> 'source',
      'medium', "order"."attribution" ->> 'medium', 'referrer', "order"."attribution" ->> 'referrer')) end, "order"."payment_method", "order"."last_activity_at", (
        select p.status from payment p where p.order_id = "order"."id"
        and p.provider not in ('gift_card', 'store_credit')
        order by p.attempt desc, p.id desc limit 1), (
        select p.error from payment p where p.order_id = "order"."id"
        and p.provider not in ('gift_card', 'store_credit')
        order by p.attempt desc, p.id desc limit 1), (
        select count(*)::int from payment p where p.order_id = "order"."id" and p.status = 'failed'), exists (
  select 1 from payment p where p.order_id = "order"."id" and p.refund_needed), exists (
        select 1 from payment p where p.order_id = "order"."id"
        and p.status in ('created', 'pending') and p.checkout_session ? 'shopperPaid'), "order"."reserved_until", "order"."draft_expired_at""#;
const DRAFT_KEYS: [&str; 20] = [
    "id", "draftNumber", "number", "customerName", "email", "totalPaise", "createdAt", "lineCount", "invoiceSentAt", "source",
    "touch", "paymentMethod", "lastActivityAt", "lastAttemptStatus", "lastAttemptError", "failedAttempts", "refundNeeded",
    "shopperPaid", "reservedUntil", "expiredAt",
];

/// `orders.listDrafts` (`listStoreDrafts`).
pub async fn list_drafts(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let status = i.opt_enum("status", &["open", "invoice_sent"])?;
    let source = i.opt_enum("source", &["checkout", "staff"])?;
    let from = iso_input(&i, "createdFrom")?;
    let to = iso_input(&i, "createdTo")?;
    let min = i.opt_int("totalMinPaise", 0, 9_007_199_254_740_991)?.map(|n| int4(n, "totalMinPaise")).transpose()?;
    let max = i.opt_int("totalMaxPaise", 0, 9_007_199_254_740_991)?.map(|n| int4(n, "totalMaxPaise")).transpose()?;

    let mut s = Sql::default();
    let mut w: Vec<String> = vec![r#""order"."status" = 'draft'"#.into()];
    let visible = format!(r#"("order"."draft_source" = 'checkout' and ("order"."draft_expired_at" is null or {REFUND_NEEDED}))"#);
    let staff = r#""order"."draft_source" is distinct from 'checkout'"#;
    w.push(match source.as_deref() {
        Some("checkout") => visible,
        Some(_) => staff.into(),
        None => format!("({staff} or {visible})"),
    });
    match status.as_deref() {
        Some("open") => w.push(format!("not {INVOICE_SENT}")),
        Some(_) => w.push(INVOICE_SENT.into()),
        None => {}
    }
    if let Some(q) = &search {
        match parse_draft_search(q) {
            Some(n) => w.push(format!(r#""order"."draft_number" = {}"#, s.p(n as i32))),
            None => {
                let like = s.p(format!("%{q}%"));
                let num = s.p(format!("%{}%", q.strip_prefix('#').unwrap_or(q)));
                w.push(format!(
                    r#"("order"."email" ilike {like} or "customer"."name" ilike {like} or ("order"."number" > 0 and cast("order"."number" as text) like {num}) or cast("order"."draft_number" as text) like {num})"#
                ));
            }
        }
    }
    if let Some(d) = from {
        w.push(format!(r#""order"."placed_at" >= {}"#, s.p(d)));
    }
    if let Some(d) = to {
        w.push(format!(r#""order"."placed_at" < {}"#, s.p(d)));
    }
    if let Some(n) = min {
        w.push(format!(r#""order"."total_paise" >= {}"#, s.p(n)));
    }
    if let Some(n) = max {
        w.push(format!(r#""order"."total_paise" <= {}"#, s.p(n)));
    }
    let wh = w.join(" and ");
    let from_sql = r#"from "order" left join "customer" on "customer"."id" = "order"."customer_id""#;
    let total: i32 = ctx
        .tx
        .query_one(&format!("select count(*)::int {from_sql} where ({wh})"), &s.refs())
        .await
        .map_err(super::db_err)?
        .get(0);
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let rows = ctx
        .tx
        .query(
            &format!(r#"select {DRAFT_COLUMNS} {from_sql} where ({wh}) order by coalesce("order"."last_activity_at", "order"."placed_at") desc, "order"."id" desc limit {lim} offset {off}"#),
            &s.refs(),
        )
        .await
        .map_err(super::db_err)?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let seen: Vec<uuid::Uuid> = if ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "draft_seen"."order_id" from "draft_seen" inner join "order" on "order"."id" = "draft_seen"."order_id" where ("draft_seen"."user_id" = $1 and "draft_seen"."order_id" = any($2) and ("order"."last_activity_at" is null or "draft_seen"."seen_at" >= "order"."last_activity_at"))"#,
            &[&ctx.scope.member.user_id, &ids],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect()
    };
    let items = rows
        .iter()
        .map(|r| {
            let mut o: Vec<(String, V)> = DRAFT_KEYS.iter().enumerate().map(|(k, key)| (key.to_string(), cell(r, k))).collect();
            let id: uuid::Uuid = r.get(0);
            o.push(("seen".into(), V::Bool(seen.contains(&id))));
            V::O(o)
        })
        .collect();
    Ok(V::obj().set("items", V::A(items)).set("total", total as i64).build())
}

// ---------------------------------------------------------------- abandoned checkouts

const LINE_COUNT: &str = "(select coalesce(sum(cl.quantity), 0)::int from cart_line cl where cl.cart_id = cart.id)";
const SUBTOTAL: &str = "(select coalesce(sum(cl.quantity * cl.unit_price_paise), 0)::int from cart_line cl where cl.cart_id = cart.id)";
const FIRST_TITLE: &str = "(select p.title from cart_line cl join variant v on v.id = cl.variant_id join product p on p.id = v.product_id where cl.cart_id = cart.id order by cl.id limit 1)";

fn converted_to_sale() -> String {
    format!(r#"("cart"."status" = 'converted' and not exists (select 1 from "order" where "order"."cart_id" = "cart"."id" and {PAYMENT_NOT_FINISHED}))"#)
}
fn ordered_elsewhere(extra: &str) -> String {
    format!(
        r#"exists (select 1 from "order" where "order"."store_id" = "cart"."store_id"
    and "order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false
    and "order"."imported_from" is null and not {PAYMENT_NOT_FINISHED}
    and ("order"."cart_id" is null or "order"."cart_id" <> "cart"."id")
    and "order"."placed_at" >= "cart"."updated_at"
    and "order"."placed_at" < "cart"."updated_at" + interval '7 days'
    and (("cart"."customer_id" is not null and "order"."customer_id" = "cart"."customer_id")
      or ("cart"."email" is not null and lower("order"."email") = lower("cart"."email"))
      or ("cart"."phone" is not null and "order"."phone" = "cart"."phone"))
    {extra})"#
    )
}
fn recovered() -> String {
    format!(
        "({} or {})",
        converted_to_sale(),
        ordered_elsewhere(r#"and "cart"."recovery_sent_at" is not null and "order"."placed_at" >= "cart"."recovery_sent_at""#)
    )
}

/// `abandonedWhere(now, since, until)`.
fn abandoned_where(s: &mut Sql, now: DateTime<Utc>, since: DateTime<Utc>) -> String {
    let settled = now - Duration::hours(1);
    let test = s.p("%@simulator.amazonses.com".to_string());
    let since = s.p(since);
    let until = s.p(settled);
    format!(
        r#"("cart"."email" is not null or "cart"."phone" is not null) and coalesce("cart"."email", '') not ilike {test} and "cart"."updated_at" >= {since} and "cart"."updated_at" < {until} and {LINE_COUNT} > 0 and (not {} or "cart"."recovery_sent_at" is not null) and not {}"#,
        converted_to_sale(),
        ordered_elsewhere(r#"and ("cart"."recovery_sent_at" is null or "order"."placed_at" < "cart"."recovery_sent_at")"#)
    )
}

/// `orders.listAbandoned` (`listAbandoned`).
pub async fn list_abandoned(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let since_days = i.opt_int("sinceDays", 1, 90)?.unwrap_or(30);
    let status = i.opt_enum("status", &["not_recovered", "reminder_sent", "recovered"])?;
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let from = iso_input(&i, "activeFrom")?;
    let to = iso_input(&i, "activeTo")?;
    let vmin = i.opt_int("valueMinPaise", 0, 9_007_199_254_740_991)?.map(|n| int4(n, "valueMinPaise")).transpose()?;
    let vmax = i.opt_int("valueMaxPaise", 0, 9_007_199_254_740_991)?.map(|n| int4(n, "valueMaxPaise")).transpose()?;
    let contact = i.opt_enum("contact", &["email", "phone", "both"])?;
    let channels = i.opt_arr("channels", 0, CHANNELS.len(), enum_item(CHANNELS))?.unwrap_or_default();

    let now = super::dashboard::ms(Utc::now());
    let since = from.unwrap_or(now - Duration::days(since_days));
    let mut s = Sql::default();
    let mut w = vec![abandoned_where(&mut s, now, since)];
    if let Some(d) = to {
        w.push(format!(r#""cart"."updated_at" < {}"#, s.p(d)));
    }
    if let Some(n) = vmin {
        w.push(format!("{SUBTOTAL} >= {}", s.p(n)));
    }
    if let Some(n) = vmax {
        w.push(format!("{SUBTOTAL} <= {}", s.p(n)));
    }
    if matches!(contact.as_deref(), Some("email" | "both")) {
        w.push(r#""cart"."email" is not null"#.into());
    }
    if matches!(contact.as_deref(), Some("phone" | "both")) {
        w.push(r#""cart"."phone" is not null"#.into());
    }
    if !channels.is_empty() {
        let named: Vec<String> = channels.iter().filter(|c| *c != "untracked").cloned().collect();
        let mut or: Vec<String> = vec![];
        if channels.iter().any(|c| c == "untracked") {
            or.push(r#""cart"."attribution"->>'channel' is null"#.into());
        }
        if !named.is_empty() {
            or.push(format!(r#""cart"."attribution"->>'channel' = any({}::text[])"#, s.p(named)));
        }
        w.push(format!("({})", or.join(" or ")));
    }
    match status.as_deref() {
        Some("recovered") => w.push(recovered()),
        Some("not_recovered") => w.push(format!("not {}", recovered())),
        Some(_) => w.push(format!(r#"(not {} and "cart"."recovery_sent_at" is not null)"#, recovered())),
        None => {}
    }
    if let Some(q) = &search {
        let like = s.p(format!("%{q}%"));
        w.push(format!(r#"("cart"."email" ilike {like} or "cart"."phone" ilike {like} or "cart"."customer_name" ilike {like})"#));
    }
    let wh = w.join(" and ");
    let total: i32 = ctx
        .tx
        .query_one(&format!(r#"select count(*)::int from "cart" where ({wh})"#), &s.refs())
        .await
        .map_err(super::db_err)?
        .get(0);
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let q = format!(
        r#"select "id", "email", "phone", "customer_name", {}, "updated_at", "recovery_sent_at", {FIRST_TITLE}, {LINE_COUNT}, {SUBTOTAL}, "attribution"->>'channel', case when "attribution" ->> 'channel' is null then null
    else jsonb_strip_nulls(jsonb_build_object(
      'channel', "attribution" ->> 'channel', 'source', "attribution" ->> 'source',
      'medium', "attribution" ->> 'medium', 'referrer', "attribution" ->> 'referrer')) end from "cart" where ({wh}) order by "cart"."updated_at" desc limit {lim} offset {off}"#,
        recovered()
    );
    let rows = ctx.tx.query(&q, &s.refs()).await.map_err(super::db_err)?;
    const KEYS: [&str; 12] = [
        "id", "email", "phone", "customerName", "recovered", "updatedAt", "recoverySentAt", "firstTitle", "itemCount", "subtotalPaise", "channel", "touch",
    ];
    let items = rows.iter().map(|r| V::O(KEYS.iter().enumerate().map(|(k, key)| (key.to_string(), cell(r, k))).collect())).collect();
    Ok(V::obj().set("items", V::A(items)).set("total", total as i64).build())
}

/// `orders.abandonedStats` (`abandonedStats`, last `days` days, 7 by default).
pub async fn abandoned_stats(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let days = i.opt_int("days", 1, 90)?.unwrap_or(7);
    let now = super::dashboard::ms(Utc::now());
    let mut s = Sql::default();
    let wh = abandoned_where(&mut s, now, now - Duration::days(days));
    let q = format!(r#"select {}, {SUBTOTAL}, "recovery_sent_at" from "cart" where ({wh})"#, recovered());
    let rows = ctx.tx.query(&q, &s.refs()).await.map_err(super::db_err)?;
    let carts = rows.len() as i64;
    let rec = rows.iter().filter(|r| r.get::<_, bool>(0)).count() as i64;
    let value: i64 = rows.iter().filter(|r| !r.get::<_, bool>(0)).map(|r| r.get::<_, i32>(1) as i64).sum();
    let sent = rows.iter().filter(|r| r.get::<_, Option<DateTime<Utc>>>(2).is_some()).count() as i64;
    let rate = if carts == 0 { V::I(0) } else { V::F(rec as f64 / carts as f64) };
    Ok(V::obj()
        .set("carts", carts)
        .set("valuePaise", value)
        .set("recovered", rec)
        .set("recoveryRate", rate)
        .set("notRecovered", carts - rec)
        .set("remindersSent", sent)
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_search() {
        assert_eq!(parse_draft_search("D12"), Some(12));
        assert_eq!(parse_draft_search("#d - 7"), Some(7));
        assert_eq!(parse_draft_search("d0"), None);
        assert_eq!(parse_draft_search("ad12"), None);
    }
}
