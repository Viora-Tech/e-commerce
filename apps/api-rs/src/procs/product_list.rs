//! `products.list` (`listProducts`, services/product.service.ts): the Products page's rows.
use super::input::{enum_item, str_item, uuid_item};
use super::order_where::Sql;
use super::{bad_input, cell, db_err, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};
use std::collections::HashMap;

const LOW_STOCK_THRESHOLD: i32 = 5;
const STATUSES: &[&str] = &["draft", "active", "archived"];
const STOCK: &[&str] = &["in", "low", "out"];
const MISSING: &[&str] = &["weight", "box", "image", "price"];

struct ListInput {
    page: i64,
    per: i64,
    search: Option<String>,
    status: Option<String>,
    vendor: Option<String>,
    product_type: Option<String>,
    tag: Option<String>,
    stock: Option<String>,
    missing: Option<String>,
    vendors: Vec<String>,
    product_types: Vec<String>,
    tags: Vec<String>,
    collection_ids: Vec<uuid::Uuid>,
    price_min: Option<i64>,
    price_max: Option<i64>,
    created_from: Option<DateTime<Utc>>,
    created_to: Option<DateTime<Utc>>,
    ids: Option<Vec<uuid::Uuid>>,
}

/// A JS-truthy string: '' is "not given".
fn truthy(s: Option<String>) -> Option<String> {
    s.filter(|x| !x.is_empty())
}

fn js_date(s: &str) -> Option<DateTime<Utc>> {
    use chrono::Timelike;
    let d = DateTime::parse_from_rfc3339(s)
        .ok()
        .or_else(|| DateTime::parse_from_rfc3339(&s.replace('Z', ":00Z")).ok())?
        .with_timezone(&Utc);
    d.with_nanosecond(d.timestamp_subsec_millis() * 1_000_000)
}

fn read(i: &In, paged: bool) -> R<ListInput> {
    i.object(false)?;
    let uuids = |v: Vec<String>| v.into_iter().filter_map(|s| s.parse().ok()).collect::<Vec<uuid::Uuid>>();
    let date = |k: &str| -> R<Option<DateTime<Utc>>> {
        match i.opt_iso(k)? {
            None => Ok(None),
            Some(s) => js_date(&s).map(Some).ok_or_else(|| bad_input(k)),
        }
    };
    Ok(ListInput {
        // `exportRows` takes ListFiltersSchema alone: Zod strips page/perPage there.
        page: if paged { i.opt_int("page", 1, i64::MAX)?.unwrap_or(1) } else { 1 },
        per: if paged { i.opt_int("perPage", 1, 100)?.unwrap_or(25) } else { 1 },
        search: truthy(i.opt_str("search", 0, 200)?),
        status: i.opt_enum("status", STATUSES)?,
        vendor: truthy(i.opt_str("vendor", 0, 100)?),
        product_type: truthy(i.opt_str("productType", 0, 100)?),
        tag: truthy(i.opt_str("tag", 0, 50)?),
        stock: i.opt_enum("stock", STOCK)?,
        missing: i.opt_enum("missing", MISSING)?,
        vendors: i.opt_arr("vendors", 0, 50, str_item(0, 100))?.unwrap_or_default(),
        product_types: i.opt_arr("productTypes", 0, 50, str_item(0, 100))?.unwrap_or_default(),
        tags: i.opt_arr("tags", 0, 50, str_item(0, 50))?.unwrap_or_default(),
        collection_ids: uuids(i.opt_arr("collectionIds", 0, 50, uuid_item)?.unwrap_or_default()),
        // A paise bound beyond int4 fails in Postgres for TS; leave that error to TS.
        price_min: i.opt_int("priceMinPaise", 0, i32::MAX as i64)?,
        price_max: i.opt_int("priceMaxPaise", 0, i32::MAX as i64)?,
        created_from: date("createdFrom")?,
        created_to: date("createdTo")?,
        ids: i.opt_arr("ids", 0, 100, uuid_item)?.map(uuids),
    })
}

/// `listWhere(input, lowThreshold)`.
fn list_where(s: &mut Sql, f: &ListInput, low: i32) -> String {
    let mut parts = vec![format!(r#""product"."is_system_test" = {}"#, s.p(false))];
    if let Some(q) = &f.search {
        let like = format!("%{q}%");
        let (a, b, c, d, e, g) = (
            s.p(like.clone()),
            s.p(like.clone()),
            s.p(like.clone()),
            s.p(like.clone()),
            s.p(like.clone()),
            s.p(like),
        );
        parts.push(format!(
            r#"("product"."title" ilike {a} or "product"."product_type" ilike {b} or "product"."vendor" ilike {c} or "product"."handle" ilike {d} or exists (
            select 1 from variant v
            where v.product_id = "product"."id" and v.archived_at is null
              and (v.sku ilike {e} or v.barcode ilike {g})
          ))"#
        ));
    }
    if let Some(ids) = &f.ids {
        if ids.is_empty() {
            parts.push("false".into());
        } else {
            let ph: Vec<String> = ids.iter().map(|x| s.p(*x)).collect();
            parts.push(format!(r#""product"."id" in ({})"#, ph.join(", ")));
        }
    }
    if let Some(v) = &f.status {
        parts.push(format!(r#""product"."status" = {}"#, s.p(v.clone())));
    }
    if let Some(v) = &f.vendor {
        parts.push(format!(r#""product"."vendor" = {}"#, s.p(v.clone())));
    }
    if let Some(v) = &f.product_type {
        parts.push(format!(r#""product"."product_type" = {}"#, s.p(v.clone())));
    }
    if let Some(v) = &f.tag {
        parts.push(format!(r#"{} = ANY("product"."tags")"#, s.p(v.clone())));
    }
    if !f.vendors.is_empty() {
        let ph: Vec<String> = f.vendors.iter().map(|x| s.p(x.clone())).collect();
        parts.push(format!(r#""product"."vendor" in ({})"#, ph.join(", ")));
    }
    if !f.product_types.is_empty() {
        let ph: Vec<String> = f.product_types.iter().map(|x| s.p(x.clone())).collect();
        parts.push(format!(r#""product"."product_type" in ({})"#, ph.join(", ")));
    }
    if !f.tags.is_empty() {
        parts.push(format!(r#""product"."tags" && {}::text[]"#, s.p(f.tags.clone())));
    }
    if !f.collection_ids.is_empty() {
        parts.push(format!(
            r#"exists (select 1 from collection_product cp where cp.product_id = "product"."id" and cp.collection_id = any({}::uuid[]))"#,
            s.p(f.collection_ids.clone())
        ));
    }
    if f.price_min.is_some() || f.price_max.is_some() {
        let lo = s.p(f.price_min.unwrap_or(0) as i32);
        let hi = s.p(f.price_max.unwrap_or(2_147_483_647) as i32);
        parts.push(format!(
            r#"exists (select 1 from variant v where v.product_id = "product"."id" and v.archived_at is null and v.price_paise >= {lo} and v.price_paise <= {hi})"#
        ));
    }
    if let Some(d) = f.created_from {
        parts.push(format!(r#""product"."created_at" >= {}"#, s.p(d)));
    }
    if let Some(d) = f.created_to {
        parts.push(format!(r#""product"."created_at" < {}"#, s.p(d)));
    }
    match f.missing.as_deref() {
        Some("weight") => parts.push(r#""product"."is_gift_card" = false and exists (select 1 from variant v where v.product_id = "product"."id" and v.archived_at is null and coalesce(v.weight_grams, 0) = 0)"#.into()),
        Some("box") => parts.push(r#""product"."is_gift_card" = false and exists (select 1 from variant v where v.product_id = "product"."id" and v.archived_at is null and v.box_preset_id is null)"#.into()),
        Some("image") => parts.push(r#"not exists (select 1 from product_media pm where pm.product_id = "product"."id")"#.into()),
        Some("price") => parts.push(r#""product"."is_gift_card" = false and exists (select 1 from variant v where v.product_id = "product"."id" and v.archived_at is null and v.hidden_on_store = false and v.price_paise = 0)"#.into()),
        _ => {}
    }
    if let Some(st) = &f.stock {
        let units = r#"(select coalesce(sum(greatest(0, il.on_hand - il.reserved)), 0) from variant v left join inventory_level il on il.variant_id = v.id and il.fulfils_online where v.product_id = "product"."id" and v.archived_at is null)"#;
        let cond = match st.as_str() {
            "out" => "= 0".to_string(),
            "low" => format!("> 0 and {units} <= {}::int", s.p(low)),
            _ => "> 0".to_string(),
        };
        parts.push(format!("({units} {cond})"));
    }
    format!("({})", parts.join(" and "))
}

pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    let f = read(&i, true)?;
    let low: i32 = ctx
        .tx
        .query_opt(r#"select "low_stock_threshold" from "store" limit 1"#, &[])
        .await
        .map_err(db_err)?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .unwrap_or(LOW_STOCK_THRESHOLD);
    let mut s = Sql::default();
    let w = list_where(&mut s, &f, low);
    let total: i64 = ctx
        .tx
        .query_one(&format!(r#"select count(*) from "product" where {w}"#), &s.refs())
        .await
        .map_err(db_err)?
        .get(0);
    let lim = s.p(f.per);
    let off = s.p((f.page - 1) * f.per);
    let rows = ctx
        .tx
        .query(
            &format!(
                r#"select "id", "handle", "title", "status", "vendor", "product_type", "tags", "preorder_enabled", "launch_at"
                   from "product" where {w} order by "product"."created_at" desc limit {lim} offset {off}"#
            ),
            &s.refs(),
        )
        .await
        .map_err(db_err)?;
    if rows.is_empty() {
        return Ok(V::obj().set("items", V::A(vec![])).set("total", total).build());
    }
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let vrows = ctx
        .tx
        .query(
            r#"select "variant"."product_id", "variant"."price_paise", "variant"."hidden_on_store",
                 exists (select 1 from variant_component vc where vc.variant_id = "variant"."id"),
                 "sellable_stock_page"."on_hand", "sellable_stock_page"."reserved"
               from "variant"
               left join (select "inventory_level"."variant_id", sum("inventory_level"."on_hand")::int as "on_hand", sum("inventory_level"."reserved")::int as "reserved"
                          from "inventory_level" inner join "variant" on "variant"."id" = "inventory_level"."variant_id"
                          where ("inventory_level"."fulfils_online" = true and "variant"."product_id" = any($1))
                          group by "inventory_level"."variant_id") "sellable_stock_page"
                 on "sellable_stock_page"."variant_id" = "variant"."id"
               where ("variant"."product_id" = any($1) and "variant"."archived_at" is null)"#,
            &[&ids],
        )
        .await
        .map_err(db_err)?;
    struct Var {
        price: Option<i32>,
        hidden: bool,
        bundle: bool,
        on_hand: Option<i32>,
        reserved: Option<i32>,
    }
    let mut by: HashMap<uuid::Uuid, Vec<Var>> = HashMap::new();
    for r in &vrows {
        by.entry(r.get(0)).or_default().push(Var {
            price: r.get(1),
            hidden: r.get(2),
            bundle: r.get(3),
            on_hand: r.get(4),
            reserved: r.get(5),
        });
    }
    let irows = ctx
        .tx
        .query(
            r#"select "product_media"."product_id", "media"."url" from "product_media"
               inner join "media" on "media"."id" = "product_media"."media_id"
               where ("product_media"."product_id" = any($1) and "product_media"."position" = 0)"#,
            &[&ids],
        )
        .await
        .map_err(db_err)?;
    let mut images: HashMap<uuid::Uuid, V> = HashMap::new();
    for r in &irows {
        images.entry(r.get(0)).or_insert_with(|| cell(r, 1));
    }
    let empty = vec![];
    let items = rows
        .iter()
        .map(|r| {
            let id: uuid::Uuid = r.get(0);
            let vs = by.get(&id).unwrap_or(&empty);
            let shown: Vec<&Var> = vs.iter().filter(|v| !v.hidden).collect();
            let pool: Vec<&Var> = if shown.is_empty() { vs.iter().collect() } else { shown };
            let prices: Vec<i32> = pool.iter().filter_map(|v| v.price).collect();
            let available: i64 = vs
                .iter()
                .filter(|v| !v.bundle)
                .map(|v| v.on_hand.unwrap_or(0) as i64 - v.reserved.unwrap_or(0) as i64)
                .sum();
            V::obj()
                .set("id", cell(r, 0))
                .set("handle", cell(r, 1))
                .set("title", cell(r, 2))
                .set("status", cell(r, 3))
                .set("vendor", cell(r, 4))
                .set("productType", cell(r, 5))
                .set("imageUrl", images.get(&id).cloned().unwrap_or(V::Null))
                .set("tags", cell(r, 6))
                .set("preorderEnabled", cell(r, 7))
                .set("launchAt", cell(r, 8))
                .set("variantCount", vs.len() as i64)
                .set("minPricePaise", prices.iter().min().map(|x| *x as i64))
                .set("maxPricePaise", prices.iter().max().map(|x| *x as i64))
                .set("available", available)
                .build()
        })
        .collect();
    Ok(V::obj().set("total", total).set("items", V::A(items)).build())
}

/// `products.exportRows` (core `exportRows(listProductIds(filters))`): one row per variant,
/// products in title order, each product's variants in position order.
pub async fn export_rows(ctx: &Ctx<'_>, i: In) -> R<V> {
    let f = read(&i, false)?;
    super::heavy::heavy(ctx, "export").await?;
    let low: i32 = super::query_opt_c(ctx, r#"select "low_stock_threshold" from "store" limit 1"#, &[])
        .await?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .unwrap_or(LOW_STOCK_THRESHOLD);
    let mut s = Sql::default();
    let w = list_where(&mut s, &f, low);
    // rust-api-ok: the filter is built from fixed fragments with placeholders, like products.list.
    let id_rows = ctx.tx.query(&format!(r#"select "id" from "product" where {w} order by "product"."created_at" desc"#), &s.refs()).await.map_err(db_err)?;
    let ids: Vec<uuid::Uuid> = id_rows.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        return Ok(V::A(vec![]));
    }
    let products = super::query_c(
        ctx,
        r#"select "id", "handle", "title", "vendor", "product_type", "tags", "status" from "product" where "product"."id" = any($1) order by "product"."title" asc"#,
        &[&ids],
    )
    .await?;
    let variants = super::query_c(
        ctx,
        r#"select "variant"."product_id", "variant"."title", "variant"."sku", "variant"."barcode", "variant"."price_paise", "variant"."mrp_paise", "variant"."cost_paise", "variant"."weight_grams", "variant"."requires_shipping", "on_hand" from "variant" left join (select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = true group by "inventory_level"."variant_id") "sellable_stock" on "sellable_stock"."variant_id" = "variant"."id" where "variant"."product_id" = any($1) order by "variant"."position" asc"#,
        &[&ids],
    )
    .await?;
    let mut by: HashMap<uuid::Uuid, Vec<&tokio_postgres::Row>> = HashMap::new();
    for v in &variants {
        by.entry(v.get(0)).or_default().push(v);
    }
    let mut out = Vec::with_capacity(variants.len());
    for p in &products {
        let id: uuid::Uuid = p.get(0);
        for v in by.get(&id).map(|x| x.as_slice()).unwrap_or(&[]) {
            out.push(
                V::obj()
                    .set("handle", cell(p, 1))
                    .set("title", cell(p, 2))
                    .set("vendor", cell(p, 3))
                    .set("productType", cell(p, 4))
                    .set("tags", cell(p, 5))
                    .set("status", cell(p, 6))
                    .set("variantTitle", cell(v, 1))
                    .set("sku", cell(v, 2))
                    .set("barcode", cell(v, 3))
                    .set("pricePaise", cell(v, 4))
                    .set("mrpPaise", cell(v, 5))
                    .set("costPaise", cell(v, 6))
                    .set("weightGrams", cell(v, 7))
                    .set("requiresShipping", cell(v, 8))
                    .set("onHand", v.get::<_, Option<i32>>(9).unwrap_or(0) as i64)
                    .build(),
            );
        }
    }
    Ok(V::A(out))
}

#[allow(dead_code)]
fn _e() -> impl Fn(&serde_json::Value) -> Option<String> {
    enum_item(STATUSES)
}
