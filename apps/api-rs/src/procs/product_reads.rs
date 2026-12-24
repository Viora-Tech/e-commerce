//! Product page and picker reads: `products.adjustments` (Stock history card), `products.sales`
//! (Sales card), `products.searchVariants` and `products.pick` (variant / product pickers),
//! `collections.forProduct`, `inventory.history` and `inventory.searchVariants`. SQL copied from
//! Drizzle's output (`tools/sqlcall.ts`).
use super::{cell, query_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, FixedOffset, Utc};
use std::collections::HashMap;

const SEARCH_MAX: usize = 200;

fn uuid(s: &str) -> uuid::Uuid {
    uuid::Uuid::parse_str(s).expect("checked uuid")
}

fn row_obj(r: &tokio_postgres::Row, keys: &[&str]) -> V {
    V::O(keys.iter().enumerate().map(|(i, k)| (k.to_string(), cell(r, i))).collect())
}

/// `ilike` pattern TS builds: `%${search}%` (no escaping, like TS).
fn like(s: &str) -> String {
    format!("%{s}%")
}

/// `products.adjustments`: recent stock movements of one product, newest first.
pub async fn adjustments(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let pid = uuid(&i.uuid("productId")?);
    let limit = i.opt_int("limit", 1, 100)?.unwrap_or(20);
    let rows = query_c(
        ctx,
        r#"select "inventory_adjustment"."id", "variant"."title", "inventory_adjustment"."delta", "inventory_adjustment"."reason", "inventory_adjustment"."note", "inventory_adjustment"."actor_name", "inventory_adjustment"."created_at" from "inventory_adjustment" inner join "variant" on "variant"."id" = "inventory_adjustment"."variant_id" where "variant"."product_id" = $1 order by "inventory_adjustment"."created_at" desc limit $2"#,
        &[&pid, &limit],
    )
    .await?;
    let keys = ["id", "variantTitle", "delta", "reason", "note", "actorName", "createdAt"];
    Ok(V::A(rows.iter().map(|r| row_obj(r, &keys)).collect()))
}

/// `inventory.history`: one variant's movements (at one location, or with none), newest first.
pub async fn history(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let vid = uuid(&i.uuid("variantId")?);
    let loc = i.opt_uuid("locationId")?.map(|s| uuid(&s));
    let limit = 100i64;
    let rows = match loc {
        Some(l) => query_c(
            ctx,
            r#"select "id", "delta", "reason", "note", "actor_name", "location_id", "created_at" from "inventory_adjustment" where ("inventory_adjustment"."variant_id" = $1 and ("inventory_adjustment"."location_id" = $2 or "inventory_adjustment"."location_id" is null)) order by "inventory_adjustment"."created_at" desc limit $3"#,
            &[&vid, &l, &limit],
        )
        .await?,
        None => query_c(
            ctx,
            r#"select "id", "delta", "reason", "note", "actor_name", "location_id", "created_at" from "inventory_adjustment" where "inventory_adjustment"."variant_id" = $1 order by "inventory_adjustment"."created_at" desc limit $2"#,
            &[&vid, &limit],
        )
        .await?,
    };
    let keys = ["id", "delta", "reason", "note", "actorName", "locationId", "createdAt"];
    Ok(V::A(rows.iter().map(|r| row_obj(r, &keys)).collect()))
}

/// `collections.forProduct`: the ids of the collections the product sits in.
pub async fn collections_for_product(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let pid = uuid(&i.uuid("productId")?);
    let rows = query_c(
        ctx,
        r#"select "product_id", "collection_id" from "collection_product" where "collection_product"."product_id" = any($1)"#,
        &[&vec![pid]],
    )
    .await?;
    Ok(V::A(rows.iter().map(|r| V::S(r.get::<_, uuid::Uuid>(1).to_string())).collect()))
}

const PRODUCT_SALES_DAYS: i64 = 90;

fn ist() -> FixedOffset {
    FixedOffset::east_opt(5 * 3600 + 1800).expect("ist")
}
fn ist_iso(d: DateTime<Utc>) -> String {
    d.with_timezone(&ist()).format("%Y-%m-%d").to_string()
}
/// `Math.round`.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

struct SaleLine {
    order: uuid::Uuid,
    buyer: String,
    quantity: i64,
    net_units: i64,
    unit: i64,
    subtotal: i64,
    discount: i64,
    day: String,
}

/// `orderNet`: the lines' value, less their share of the order's discount and refunds.
fn order_net(lines: &[&SaleLine], refunded: i64) -> (i64, i64) {
    let Some(first) = lines.first() else { return (0, 0) };
    let gross: i64 = lines.iter().map(|l| l.quantity * l.unit).sum();
    let subtotal = first.subtotal.max(gross);
    let part = |amount: i64| -> i64 {
        if subtotal > 0 {
            js_round((amount.max(0) as f64 * gross as f64) / subtotal as f64) as i64
        } else {
            0
        }
    };
    let discount = gross.min(part(first.discount));
    let refund = (gross - discount).min(part(refunded));
    (gross, gross - discount - refund)
}

/// `products.sales`: the product's last 90 days (units net of returns, orders, buyers, gross,
/// net) and net sales per IST day.
pub async fn sales(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let pid = uuid(&i.uuid("productId")?);
    let now = Utc::now();
    let now = DateTime::from_timestamp_millis(now.timestamp_millis()).unwrap_or(now);
    let from = now - Duration::milliseconds(PRODUCT_SALES_DAYS * 86_400_000);
    let rows = query_c(
        ctx,
        r#"select "order"."id", coalesce("order"."customer_id"::text, lower("order"."email"), "order"."id"::text), "order_line"."quantity", ("order_line"."quantity" - least((select coalesce(sum("return_request_line"."quantity"), 0)
  from "return_request_line" join "return_request" on "return_request"."id" = "return_request_line"."return_request_id"
  where "return_request_line"."order_line_id" = "order_line"."id"
    and "return_request"."status" not in ('rejected', 'cancelled')
    and ("return_request"."kind" <> 'warranty' or "return_request"."resolution" in ('refund', 'store_credit', 'exchange'))), "order_line"."quantity")), (case when "order"."carried_over_paise" is null then "order_line"."unit_price_paise" else coalesce("order_line"."unit_price_paise" - round("order_line"."unit_price_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), (case when "order"."carried_over_paise" is null then "order"."subtotal_paise" else coalesce("order"."subtotal_paise" - round("order"."subtotal_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), (case when "order"."carried_over_paise" is null then "order"."discount_paise" else coalesce("order"."discount_paise" - round("order"."discount_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end), "order"."placed_at" from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" where ("variant"."product_id" = $1 and "order_line"."gift_card" = $2 and (("order"."status" <> $3 and ("order"."is_test" = $4 and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))) and "order"."status" <> $5 and ("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")) and "order"."placed_at" >= $6)"#,
        &[&pid, &false, &"draft", &false, &"cancelled", &from],
    )
    .await?;
    let int = |r: &tokio_postgres::Row, i: usize| -> i64 {
        match r.columns()[i].type_() {
            &tokio_postgres::types::Type::INT8 => r.get::<_, Option<i64>>(i).unwrap_or(0),
            _ => r.get::<_, Option<i32>>(i).map(i64::from).unwrap_or(0),
        }
    };
    let lines: Vec<SaleLine> = rows
        .iter()
        .map(|r| SaleLine {
            order: r.get(0),
            buyer: r.get::<_, Option<String>>(1).unwrap_or_default(),
            quantity: int(r, 2),
            net_units: int(r, 3),
            unit: int(r, 4),
            subtotal: int(r, 5),
            discount: int(r, 6),
            day: ist_iso(r.get::<_, DateTime<Utc>>(7)),
        })
        .collect();
    // Orders in first-seen order (a JS Map).
    let mut order_ids: Vec<uuid::Uuid> = Vec::new();
    let mut by_order: HashMap<uuid::Uuid, Vec<&SaleLine>> = HashMap::new();
    for l in &lines {
        by_order.entry(l.order).or_insert_with(|| {
            order_ids.push(l.order);
            Vec::new()
        });
        by_order.get_mut(&l.order).expect("entry").push(l);
    }
    let mut refunded: HashMap<uuid::Uuid, i64> = HashMap::new();
    if !order_ids.is_empty() {
        let rs = query_c(
            ctx,
            r#"select "order_id", coalesce(sum("amount_paise"), 0)::int from "refund" where ("refund"."order_id" = any($1) and "refund"."status" in ($2, $3)) group by "refund"."order_id""#,
            &[&order_ids, &"processed", &"manual"],
        )
        .await?;
        for r in rs {
            refunded.insert(r.get(0), i64::from(r.get::<_, i32>(1)));
        }
    }
    let (mut units, mut gross_paise, mut net_paise) = (0i64, 0i64, 0i64);
    let mut per_day: HashMap<String, i64> = HashMap::new();
    for id in &order_ids {
        let ls = &by_order[id];
        let (gross, net) = order_net(ls, refunded.get(id).copied().unwrap_or(0));
        units += ls.iter().map(|l| l.net_units).sum::<i64>();
        gross_paise += gross;
        net_paise += net;
        *per_day.entry(ls[0].day.clone()).or_insert(0) += net;
    }
    let buyers: std::collections::HashSet<&str> = lines.iter().map(|l| l.buyer.as_str()).collect();
    let daily: Vec<V> = (0..PRODUCT_SALES_DAYS)
        .map(|k| {
            let day = ist_iso(now - Duration::milliseconds((PRODUCT_SALES_DAYS - 1 - k) * 86_400_000));
            let net = per_day.get(&day).copied().unwrap_or(0);
            V::obj().set("day", day).set("netPaise", net).build()
        })
        .collect();
    Ok(V::obj()
        .set("units", units)
        .set("orders", order_ids.len() as i64)
        .set("buyers", buyers.len() as i64)
        .set("grossPaise", gross_paise)
        .set("netPaise", net_paise)
        .set("days", PRODUCT_SALES_DAYS)
        .set("from", from)
        .set("daily", V::A(daily))
        .build())
}

/// `products.searchVariants`: up to `limit` matching products, every live variant of each.
pub async fn search_variants(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let limit = i.opt_int("limit", 1, 50)?.unwrap_or(20);
    let ids: Option<Vec<uuid::Uuid>> = i
        .opt_arr("ids", 0, 50, super::input::uuid_item)?
        .filter(|v| !v.is_empty())
        .map(|v| v.iter().map(|s| uuid(s)).collect());
    const LIVE: &str = r#""variant"."archived_at" is null and "product"."status" <> $1 and "product"."is_system_test" = $2"#;
    let (archived, f) = ("archived", false);
    let pats = search.as_deref().map(like);
    let matches = match (&ids, &pats) {
        // rust-api-ok: fixed fragments and $n placeholders only
        (Some(ids), Some(p)) => query_c(ctx, &format!(r#"select distinct "product"."id", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where (({LIVE} and "variant"."id" = any($3)) and ("product"."title" ilike $4 or "variant"."sku" ilike $4 or "variant"."title" ilike $4)) order by "product"."title" asc, "product"."id" asc limit $5"#), &[&archived, &f, ids, p, &limit]).await?,
        // rust-api-ok: fixed fragments and $n placeholders only
        (Some(ids), None) => query_c(ctx, &format!(r#"select distinct "product"."id", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ({LIVE} and "variant"."id" = any($3)) order by "product"."title" asc, "product"."id" asc limit $4"#), &[&archived, &f, ids, &limit]).await?,
        // rust-api-ok: fixed fragments and $n placeholders only
        (None, Some(p)) => query_c(ctx, &format!(r#"select distinct "product"."id", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where (({LIVE}) and ("product"."title" ilike $3 or "variant"."sku" ilike $3 or "variant"."title" ilike $3)) order by "product"."title" asc, "product"."id" asc limit $4"#), &[&archived, &f, p, &limit]).await?,
        // rust-api-ok: fixed fragments and $n placeholders only
        (None, None) => query_c(ctx, &format!(r#"select distinct "product"."id", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ({LIVE}) order by "product"."title" asc, "product"."id" asc limit $3"#), &[&archived, &f, &limit]).await?,
    };
    if matches.is_empty() {
        return Ok(V::A(vec![]));
    }
    let pids: Vec<uuid::Uuid> = matches.iter().map(|r| r.get(0)).collect();
    const COLS: &str = r#""variant"."id", "product"."id", "product"."title", "variant"."title", "variant"."sku", "variant"."price_paise", "product"."is_gift_card", coalesce((
        select m.url from "media" m where m.id = "variant"."media_id"), (
        select m2.url from "product_media" pm join "media" m2 on m2.id = pm.media_id
        where pm.product_id = "product"."id" order by pm.position limit 1)) from "variant" inner join "product" on "product"."id" = "variant"."product_id""#;
    let rows = match &ids {
        // rust-api-ok: fixed fragments and $n placeholders only
        Some(ids) => query_c(ctx, &format!(r#"select {COLS} where (({LIVE} and "variant"."id" = any($3)) and "product"."id" = any($4)) order by "product"."title" asc, "product"."id" asc, "variant"."position" asc"#), &[&archived, &f, ids, &pids]).await?,
        // rust-api-ok: fixed fragments and $n placeholders only
        None => query_c(ctx, &format!(r#"select {COLS} where (({LIVE}) and "product"."id" = any($3)) order by "product"."title" asc, "product"."id" asc, "variant"."position" asc"#), &[&archived, &f, &pids]).await?,
    };
    let keys = ["variantId", "productId", "title", "variantTitle", "sku", "pricePaise", "giftCard", "imageUrl"];
    Ok(V::A(rows.iter().map(|r| row_obj(r, &keys)).collect()))
}

/// `products.pick`: products for the "Select products" dialog with their variants.
pub async fn pick(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let collection = i.opt_uuid("collectionId")?.map(|s| uuid(&s));
    let ptype = i.opt_str("productType", 0, 100)?.filter(|s| !s.is_empty());
    let status = i.opt_enum("status", &["draft", "active", "archived"])?;
    let limit = i.opt_int("limit", 1, 50)?.unwrap_or(30);
    let offset = i.opt_int("offset", 0, 100_000)?.unwrap_or(0);
    let ids: Vec<uuid::Uuid> = i.opt_arr("ids", 0, 100, super::input::uuid_item)?.unwrap_or_default().iter().map(|s| uuid(s)).collect();
    let vids: Vec<uuid::Uuid> = i.opt_arr("variantIds", 0, 100, super::input::uuid_item)?.unwrap_or_default().iter().map(|s| uuid(s)).collect();
    let lookup = !ids.is_empty() || !vids.is_empty();

    let mut params: Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>> = vec![Box::new(false)];
    let mut conds = vec![r#""product"."is_system_test" = $1"#.to_string()];
    let add = |params: &mut Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>>, v: Box<dyn tokio_postgres::types::ToSql + Sync + Send>| {
        params.push(v);
        params.len()
    };
    if lookup {
        let mut ors = Vec::new();
        if !ids.is_empty() {
            let n = add(&mut params, Box::new(ids.clone()));
            ors.push(format!(r#""product"."id" = any(${n})"#));
        }
        if !vids.is_empty() {
            let n = add(&mut params, Box::new(vids.clone()));
            ors.push(format!(r#"exists (select 1 from "variant" v where v.product_id = "product"."id" and v.id = any(${n}::uuid[]))"#));
        }
        conds.push(if ors.len() == 1 { ors.remove(0) } else { format!("({})", ors.join(" or ")) });
    }
    match (&status, lookup) {
        (Some(s), _) => {
            let n = add(&mut params, Box::new(s.clone()));
            conds.push(format!(r#""product"."status" = ${n}"#));
        }
        (None, false) => {
            let n = add(&mut params, Box::new("archived".to_string()));
            conds.push(format!(r#""product"."status" <> ${n}"#));
        }
        (None, true) => {}
    }
    if let Some(t) = &ptype {
        let n = add(&mut params, Box::new(t.clone()));
        conds.push(format!(r#""product"."product_type" = ${n}"#));
    }
    if let Some(c) = collection {
        let n = add(&mut params, Box::new(c));
        conds.push(format!(r#"exists (select 1 from collection_product cp where cp.product_id = "product"."id" and cp.collection_id = ${n})"#));
    }
    if let Some(s) = &search {
        let a = add(&mut params, Box::new(like(s)));
        conds.push(format!(r#"("product"."title" ilike ${a} or exists (select 1 from variant v where v.product_id = "product"."id" and v.sku ilike ${a}))"#));
    }
    let ln = add(&mut params, Box::new(limit));
    let on = add(&mut params, Box::new(offset));
    let q = format!(
        // rust-api-ok: fixed fragments and $n placeholders only
        r#"select "id", "title", "status", "is_gift_card", (
        select m.url from "product_media" pm join "media" m on m.id = pm.media_id
        where pm.product_id = product.id order by pm.position limit 1) from "product" where ({}) order by "product"."title" asc, "product"."id" asc limit ${ln} offset ${on}"#,
        conds.join(" and ")
    );
    let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = params.iter().map(|b| b.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
    // rust-api-ok: shape changes with the filters (prepared once, rule 3)
    let rows = ctx.tx.query(&q, &refs).await.map_err(super::db_err)?;
    if rows.is_empty() {
        return Ok(V::A(vec![]));
    }
    let pids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    const VCOLS: &str = r#"select "variant"."id", "variant"."product_id", "variant"."title", "variant"."sku", "variant"."price_paise", "variant"."cost_paise", "variant"."hidden_on_store", "on_hand", "reserved" from "variant" left join (select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = $1 group by "inventory_level"."variant_id") "sellable_stock" on "sellable_stock"."variant_id" = "variant"."id""#;
    let vrows = if lookup {
        query_c(ctx, &format!(r#"{VCOLS} where "variant"."product_id" = any($2) order by "variant"."position" asc"#), &[&true, &pids]).await?
    } else {
        query_c(ctx, &format!(r#"{VCOLS} where ("variant"."product_id" = any($2) and "variant"."archived_at" is null) order by "variant"."position" asc"#), &[&true, &pids]).await?
    };
    let out = rows
        .iter()
        .map(|r| {
            let pid: uuid::Uuid = r.get(0);
            let shown: Vec<&tokio_postgres::Row> = vrows.iter().filter(|v| v.get::<_, uuid::Uuid>(1) == pid).collect();
            let avail = |v: &tokio_postgres::Row| v.get::<_, Option<i32>>(7).unwrap_or(0) as i64 - v.get::<_, Option<i32>>(8).unwrap_or(0) as i64;
            let vs: Vec<V> = shown
                .iter()
                .map(|v| {
                    V::obj()
                        .set("id", cell(v, 0))
                        .set("title", cell(v, 2))
                        .set("sku", cell(v, 3))
                        .set("pricePaise", cell(v, 4))
                        .set("costPaise", cell(v, 5))
                        .set("available", avail(v))
                        .build()
                })
                .collect();
            // `listedPriceRange`: the variants shown on the store, else all of them.
            let visible: Vec<&&tokio_postgres::Row> = shown.iter().filter(|v| !v.get::<_, bool>(6)).collect();
            let pool: Vec<Option<i32>> = if visible.is_empty() {
                shown.iter().map(|v| v.get(4)).collect()
            } else {
                visible.iter().map(|v| v.get(4)).collect()
            };
            let prices: Vec<i32> = pool.into_iter().flatten().collect();
            let min = prices.iter().min().map(|p| V::I(*p as i64)).unwrap_or(V::Null);
            let max = prices.iter().max().map(|p| V::I(*p as i64)).unwrap_or(V::Null);
            let sku = shown.first().map(|v| cell(v, 3)).unwrap_or(V::Null);
            let total: i64 = shown.iter().map(|v| avail(v)).sum();
            V::obj()
                .set("id", cell(r, 0))
                .set("title", cell(r, 1))
                .set("status", cell(r, 2))
                .set("giftCard", cell(r, 3))
                .set("imageUrl", cell(r, 4))
                .set("sku", sku)
                .set("pricePaiseMin", min)
                .set("pricePaiseMax", max)
                .set("available", total)
                .set("variants", V::A(vs))
                .build()
        })
        .collect();
    Ok(V::A(out))
}

/// `inventory.searchVariants`: the purchase order / transfer picker.
pub async fn inventory_search(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let term = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let loc = i.opt_uuid("locationId")?.map(|s| uuid(&s));
    let limit = i.opt_int("limit", 1, 50)?.unwrap_or(20);
    const COLS: &str = r#"select "variant"."id", "product"."id", "product"."title", "variant"."title", "variant"."sku", "variant"."hidden_on_store", "variant"."media_id", "variant"."cost_paise", "variant"."barcode", "product"."track_serials", "variant"."track_inventory", exists (
  select 1 from "variant_component" vc where vc.variant_id = "variant"."id"), coalesce("inventory_level"."on_hand", 0), coalesce("inventory_level"."reserved", 0) from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join "inventory_level" on "#;
    const PRIMARY: &str = r#"("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."id" = (
    select il.id from inventory_level il join location l on l.id = il.location_id
    where il.variant_id = "variant"."id" and il.fulfils_online
    order by l.is_default desc, l.priority, l.id limit 1))"#;
    let (archived, f) = ("archived", false);
    let pat = term.as_deref().map(like);
    let rows = match (loc, &pat) {
        (Some(l), Some(p)) => query_c(ctx, &format!(r#"{COLS}("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."location_id" = $1) where ("variant"."archived_at" is null and "product"."status" <> $2 and "product"."is_system_test" = $3 and ("product"."title" ilike $4 or "variant"."title" ilike $4 or "variant"."sku" ilike $4)) order by "product"."title" asc, "variant"."position" asc limit $5"#), &[&l, &archived, &f, p, &limit]).await?,
        (Some(l), None) => query_c(ctx, &format!(r#"{COLS}("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."location_id" = $1) where ("variant"."archived_at" is null and "product"."status" <> $2 and "product"."is_system_test" = $3) order by "product"."title" asc, "variant"."position" asc limit $4"#), &[&l, &archived, &f, &limit]).await?,
        (None, Some(p)) => query_c(ctx, &format!(r#"{COLS}{PRIMARY} where ("variant"."archived_at" is null and "product"."status" <> $1 and "product"."is_system_test" = $2 and ("product"."title" ilike $3 or "variant"."title" ilike $3 or "variant"."sku" ilike $3)) order by "product"."title" asc, "variant"."position" asc limit $4"#), &[&archived, &f, p, &limit]).await?,
        (None, None) => query_c(ctx, &format!(r#"{COLS}{PRIMARY} where ("variant"."archived_at" is null and "product"."status" <> $1 and "product"."is_system_test" = $2) order by "product"."title" asc, "variant"."position" asc limit $3"#), &[&archived, &f, &limit]).await?,
    };
    let keys: Vec<(uuid::Uuid, Option<uuid::Uuid>)> = rows.iter().map(|r| (r.get(1), r.get(6))).collect();
    let (by_media, covers) = super::inventory::image_maps(ctx, &keys).await?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let pid: uuid::Uuid = r.get(1);
                let mid: Option<uuid::Uuid> = r.get(6);
                let on_hand = r.get::<_, i32>(12) as i64;
                let committed = r.get::<_, i32>(13) as i64;
                let own = mid.and_then(|m| by_media.get(&m)).filter(|u| !u.is_empty());
                let image = own.or_else(|| covers.get(&pid)).filter(|u| !u.is_empty()).cloned();
                V::obj()
                    .set("variantId", cell(r, 0))
                    .set("productId", cell(r, 1))
                    .set("productTitle", cell(r, 2))
                    .set("variantTitle", cell(r, 3))
                    .set("sku", cell(r, 4))
                    .set("hiddenOnStore", cell(r, 5))
                    .set("costPaise", cell(r, 7))
                    .set("barcode", cell(r, 8))
                    .set("trackSerials", cell(r, 9))
                    .set("trackInventory", cell(r, 10))
                    .set("madeFromOthers", cell(r, 11))
                    .set("onHand", on_hand)
                    .set("committed", committed)
                    .set("available", on_hand - committed)
                    .set("imageUrl", image.map(V::S).unwrap_or(V::Null))
                    .build()
            })
            .collect(),
    ))
}

/// `inventory.findByCode`: live variants whose barcode or SKU is exactly the code (case aside),
/// with what a bundle is made from.
pub async fn find_by_code(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let code = i.opt_str("code", 1, 100)?.ok_or_else(|| super::bad_input("code"))?;
    let wanted = js_trim(&code).to_lowercase();
    let max = 20i64;
    let rows = query_c(
        ctx,
        r#"select "variant"."id", "product"."id", "product"."title", "variant"."title", "variant"."sku", "variant"."barcode", "variant"."track_inventory", "product"."track_serials", "on_hand", "reserved", coalesce((
        select m.url from "media" m where m.id = "variant"."media_id"), (
        select m2.url from "product_media" pm join "media" m2 on m2.id = pm.media_id
        where pm.product_id = "product"."id" order by pm.position limit 1)) from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join (select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = $1 group by "inventory_level"."variant_id") "sellable_stock" on "sellable_stock"."variant_id" = "variant"."id" where ("variant"."archived_at" is null and "product"."status" <> $2 and "product"."is_system_test" = $3 and (lower(trim("variant"."barcode")) = $4 or lower(trim("variant"."sku")) = $4)) order by "product"."title" asc, "variant"."position" asc limit $5"#,
        &[&true, &"archived", &false, &wanted, &max],
    )
    .await?;
    if rows.is_empty() {
        return Ok(V::A(vec![]));
    }
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let parts = query_c(
        ctx,
        r#"select "variant_component"."variant_id", "variant_component"."quantity", "product"."title", "variant"."title" from "variant_component" left join "variant" on "variant"."id" = "variant_component"."component_variant_id" left join "product" on "product"."id" = "variant"."product_id" where "variant_component"."variant_id" = any($1) order by "variant_component"."id" asc"#,
        &[&ids],
    )
    .await?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let vid: uuid::Uuid = r.get(0);
                let made: Vec<V> = parts
                    .iter()
                    .filter(|p| p.get::<_, uuid::Uuid>(0) == vid)
                    .map(|p| {
                        let label = match p.get::<_, Option<String>>(2) {
                            None => String::new(),
                            Some(pt) => super::products::item_label(&pt, &p.get::<_, Option<String>>(3).unwrap_or_default()),
                        };
                        V::obj().set("quantity", cell(p, 1)).set("label", label).build()
                    })
                    .collect();
                let n = made.len();
                V::obj()
                    .set("variantId", cell(r, 0))
                    .set("productId", cell(r, 1))
                    .set("productTitle", cell(r, 2))
                    .set("variantTitle", cell(r, 3))
                    .set("sku", cell(r, 4))
                    .set("barcode", cell(r, 5))
                    .set("trackInventory", cell(r, 6))
                    .set("trackSerials", cell(r, 7))
                    .set("onHand", r.get::<_, Option<i32>>(8).unwrap_or(0) as i64)
                    .set("reserved", r.get::<_, Option<i32>>(9).unwrap_or(0) as i64)
                    .set("imageUrl", cell(r, 10))
                    .set("madeFrom", V::A(made))
                    .set("madeFromOthers", n > 0)
                    .build()
            })
            .collect(),
    ))
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
