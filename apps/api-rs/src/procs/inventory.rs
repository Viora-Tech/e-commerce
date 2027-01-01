//! Inventory reads: `inventory.locations` (core inventory/levels.ts `listLocations`).
use super::writes::row_v;
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;

/// The store's active locations, the default first. Like TS it first calls the
/// `ensure_default_location` SQL function, which makes the default location only if a store
/// has none (the same function, so the same write in that one case).
/// `location` in schema.ts order: (column, key).
const LOCATION_COLS: &[(&str, &str)] = &[
    ("id", "id"), ("store_id", "storeId"), ("name", "name"), ("line1", "line1"), ("line2", "line2"), ("city", "city"),
    ("state_code", "stateCode"), ("pincode", "pincode"), ("country", "country"), ("phone", "phone"), ("is_default", "isDefault"),
    ("active", "active"), ("fulfils_online_orders", "fulfilsOnlineOrders"), ("priority", "priority"),
    ("gst_registration_id", "gstRegistrationId"), ("courier_pickup", "courierPickup"), ("local_delivery", "localDelivery"),
    ("store_pickup", "storePickup"), ("created_at", "createdAt"),
];

pub async fn locations(ctx: &Ctx<'_>) -> R<V> {
    let sid = ctx.scope.member.store_id;
    ctx.tx
        .query_one("select ensure_default_location($1) as id", &[&sid])
        .await
        .map_err(db_err)?;
    // The drizzle table's key order (the database's column order differs: `created_at` came
    // before the later columns were added).
    let cols = LOCATION_COLS.iter().map(|(c, k)| format!(r#""{c}" as "{k}""#)).collect::<Vec<_>>().join(", ");
    let rows = ctx
        .tx
        .query(
            &format!(
                r#"select {cols} from "location" where "location"."active" = true order by "location"."is_default" desc, "location"."name" asc"#
            ),
            &[],
        )
        .await
        .map_err(db_err)?;
    Ok(V::A(rows.iter().map(row_v).collect()))
}

// ---------- stats, facets, list (services/inventory.service.ts) ----------

use super::input::{enum_item, raw_str_item, uuid_item};
use super::order_where::Sql;
use super::{cell, In};

/// core `LOW_STOCK_THRESHOLD`.
const LOW_STOCK_THRESHOLD: i32 = 5;
const AVAILABLE: &str = r#"coalesce("inventory_level"."on_hand", 0) - coalesce("inventory_level"."reserved", 0)"#;
const FROM: &str = r#"from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."location_id" = $1)"#;

/// `storeLowStockThreshold(tx)`: the first store row RLS shows.
async fn threshold(ctx: &Ctx<'_>) -> R<i32> {
    Ok(ctx
        .tx
        .query_opt(r#"select "low_stock_threshold" from "store" limit 1"#, &[])
        .await
        .map_err(db_err)?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .unwrap_or(LOW_STOCK_THRESHOLD))
}

fn loc_id(i: &In) -> R<uuid::Uuid> {
    uuid::Uuid::parse_str(&i.uuid("locationId")?).map_err(|_| super::bad_input("locationId"))
}

/// `inventory.stats` (`inventoryStats`).
pub async fn stats(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let loc = loc_id(&i)?;
    let low = threshold(ctx).await?;
    let q = format!(
        r#"select count(*), count(*) filter (where {AVAILABLE} <= 0), count(*) filter (where {AVAILABLE} > 0 and {AVAILABLE} <= $2), (coalesce(sum(greatest(0, coalesce("inventory_level"."on_hand", 0)) * coalesce("variant"."cost_paise", "variant"."price_paise")), 0))::text
           {FROM} where ("variant"."archived_at" is null and "variant"."track_inventory" = true and "product"."status" <> 'archived')"#
    );
    let r = ctx.tx.query_one(&q, &[&loc, &low]).await.map_err(db_err)?;
    let value: String = r.get(3);
    let value = value.parse::<i64>().map(V::I).unwrap_or_else(|_| V::F(value.parse::<f64>().unwrap_or(0.0)));
    Ok(V::obj()
        .set("skus", r.get::<_, i64>(0))
        .set("outOfStock", r.get::<_, i64>(1))
        .set("lowStock", r.get::<_, i64>(2))
        .set("valuePaise", value)
        .set("lowThreshold", low)
        .build())
}

/// `inventory.facets` (`inventoryFacets`).
pub async fn facets(ctx: &Ctx<'_>) -> R<V> {
    let col = |q: &str| q.to_string();
    let strings = |rows: Vec<tokio_postgres::Row>, drop_empty: bool| {
        V::A(rows
            .iter()
            .filter_map(|r| {
                let v: Option<String> = r.get(0);
                match v {
                    Some(s) if drop_empty && s.is_empty() => None,
                    None if drop_empty => None,
                    other => Some(other.map(V::S).unwrap_or(V::Null)),
                }
            })
            .collect())
    };
    let tx = ctx.tx;
    let vendors = tx
        .query(&col(r#"select distinct "vendor" from "product" where ("product"."is_system_test" = false and "product"."vendor" is not null and "product"."vendor" <> '') order by "product"."vendor" asc"#), &[])
        .await
        .map_err(db_err)?;
    let types = tx
        .query(r#"select distinct "product_type" from "product" where ("product"."is_system_test" = false and "product"."product_type" is not null and "product"."product_type" <> '') order by "product"."product_type" asc"#, &[])
        .await
        .map_err(db_err)?;
    let tags = tx
        .query(r#"select distinct unnest("tags") from "product" where "product"."is_system_test" = false order by 1"#, &[])
        .await
        .map_err(db_err)?;
    let cols = tx
        .query(r#"select "id", "title" from "collection" order by "collection"."title" asc"#, &[])
        .await
        .map_err(db_err)?;
    Ok(V::obj()
        .set("vendors", strings(vendors, false))
        .set("types", strings(types, false))
        .set("tags", strings(tags, true))
        .set("collections", V::A(cols.iter().map(|r| V::obj().set("id", cell(r, 0)).set("title", cell(r, 1)).build()).collect()))
        .build())
}

struct InvQuery {
    loc: uuid::Uuid,
    search: Option<String>,
    stock: Option<String>,
    vendor: Option<String>,
    product_type: Option<String>,
    vendors: Option<Vec<String>>,
    product_types: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    collection_ids: Option<Vec<String>>,
    product_status: Option<Vec<String>>,
    changed: Option<String>,
    group: Option<String>,
    sort: Option<String>,
    page: i64,
    per: i64,
}

fn inv_query(i: &In, paged: bool) -> R<InvQuery> {
    i.object(false)?;
    Ok(InvQuery {
        loc: loc_id(i)?,
        search: i.opt_str("search", 0, 200)?,
        stock: i.opt_enum("stock", &["all", "in", "low", "out"])?,
        vendor: i.opt_raw_str("vendor", 200)?,
        product_type: i.opt_raw_str("productType", 200)?,
        vendors: i.opt_arr("vendors", 0, 50, raw_str_item(200))?,
        product_types: i.opt_arr("productTypes", 0, 50, raw_str_item(200))?,
        tags: i.opt_arr("tags", 0, 50, raw_str_item(50))?,
        collection_ids: i.opt_arr("collectionIds", 0, 50, uuid_item)?,
        product_status: i.opt_arr("productStatus", 0, 2, enum_item(&["active", "draft"]))?,
        changed: i.opt_enum("changed", &["1d", "7d", "30d", "90d", "stale"])?,
        group: i.opt_enum("group", &["variant", "product"])?,
        sort: i.opt_enum("sort", &["product", "available_asc", "available_desc"])?,
        // `exportRows` omits page/perPage (Zod strips them) and reads 5000 lines by SKU.
        page: if paged { i.opt_int("page", 1, i64::MAX)?.unwrap_or(1) } else { 1 },
        per: if paged { i.opt_int("perPage", 1, 250)?.unwrap_or(25) } else { 5000 },
    })
}

/// `baseWhere`. `$1` is the location (the join), already in `s`.
fn base_where(s: &mut Sql, q: &InvQuery, low: i32) -> String {
    let mut parts: Vec<String> = vec![
        r#""variant"."archived_at" is null"#.into(),
        format!(r#""variant"."track_inventory" = {}"#, s.p(true)),
        format!(r#""product"."status" <> {}"#, s.p("archived".to_string())),
    ];
    if let Some(t) = q.search.as_deref().filter(|t| !t.is_empty()) {
        let like = format!("%{t}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like.clone()), s.p(like));
        parts.push(format!(r#"("product"."title" ilike {a} or "variant"."title" ilike {b} or "variant"."sku" ilike {c})"#));
    }
    if let Some(v) = q.vendor.as_deref().filter(|v| !v.is_empty()) {
        parts.push(format!(r#""product"."vendor" = {}"#, s.p(v.to_string())));
    }
    if let Some(v) = q.product_type.as_deref().filter(|v| !v.is_empty()) {
        parts.push(format!(r#""product"."product_type" = {}"#, s.p(v.to_string())));
    }
    let list = |s: &mut Sql, col: &str, xs: &[String]| {
        let ps: Vec<String> = xs.iter().map(|x| s.p(x.clone())).collect();
        format!(r#"{col} in ({})"#, ps.join(", "))
    };
    if let Some(v) = q.vendors.as_ref().filter(|v| !v.is_empty()) {
        parts.push(list(s, r#""product"."vendor""#, v));
    }
    if let Some(v) = q.product_types.as_ref().filter(|v| !v.is_empty()) {
        parts.push(list(s, r#""product"."product_type""#, v));
    }
    if let Some(v) = q.tags.as_ref().filter(|v| !v.is_empty()) {
        parts.push(format!(r#""product"."tags" && {}::text[]"#, s.p(v.clone())));
    }
    if let Some(v) = q.collection_ids.as_ref().filter(|v| !v.is_empty()) {
        let ids: Vec<uuid::Uuid> = v.iter().filter_map(|x| uuid::Uuid::parse_str(x).ok()).collect();
        parts.push(format!(
            "exists (\n          select 1 from collection_product cp\n          where cp.product_id = \"product\".\"id\"\n            and cp.collection_id = any({}::uuid[])\n        )",
            s.p(ids)
        ));
    }
    if let Some(v) = q.product_status.as_ref().filter(|v| !v.is_empty()) {
        let ps: Vec<String> = v.iter().map(|x| s.p(x.clone())).collect();
        parts.push(format!(r#""product"."status" in ({})"#, ps.join(", ")));
    }
    match q.stock.as_deref() {
        Some("out") => parts.push(format!("{AVAILABLE} <= 0")),
        Some("low") => parts.push(format!("{AVAILABLE} > 0 and {AVAILABLE} <= {}", s.p(low))),
        Some("in") => parts.push(format!("{AVAILABLE} > {}", s.p(low))),
        _ => {}
    }
    let within = |s: &mut Sql, days: i32| {
        let l = s.p(q.loc);
        let d = s.p(days);
        format!("exists (select 1 from \"inventory_adjustment\" a where a.variant_id = \"variant\".\"id\"\n    and (a.location_id = {l} or a.location_id is null)\n    and a.created_at >= now() - make_interval(days => {d}))")
    };
    match q.changed.as_deref() {
        Some("stale") => {
            let w = within(s, 90);
            parts.push(format!("not {w}"))
        }
        Some(c) => {
            let days = match c { "1d" => 1, "7d" => 7, "30d" => 30, _ => 90 };
            parts.push(within(s, days))
        }
        None => {}
    }
    format!("({})", parts.join(" and "))
}

const ROW_COLS: &str = r#""variant"."id", "product"."id", "product"."title", "variant"."title", "variant"."sku", "variant"."hidden_on_store", "variant"."media_id", "variant"."cost_paise", coalesce("inventory_level"."on_hand", 0), coalesce("inventory_level"."reserved", 0), coalesce("inventory_level"."incoming", 0)"#;

/// `imagesFor`: each media id's url, and each product's cover (gallery position 0), for rows
/// given as (product id, variant media id).
pub(super) async fn image_maps(
    ctx: &Ctx<'_>,
    rows: &[(uuid::Uuid, Option<uuid::Uuid>)],
) -> R<(std::collections::HashMap<uuid::Uuid, String>, std::collections::HashMap<uuid::Uuid, String>)> {
    use std::collections::HashMap;
    let mut by_media: HashMap<uuid::Uuid, String> = HashMap::new();
    let mut covers: HashMap<uuid::Uuid, String> = HashMap::new();
    if !rows.is_empty() {
        let media: Vec<uuid::Uuid> = rows.iter().filter_map(|r| r.1).collect();
        if !media.is_empty() {
            let ps: Vec<String> = (1..=media.len()).map(|k| format!("${k}")).collect();
            let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = media.iter().map(|m| m as _).collect();
            let rs = ctx
                .tx
                .query(&format!(r#"select "id", "url" from "media" where "media"."id" in ({})"#, ps.join(", ")), &refs)
                .await
                .map_err(db_err)?;
            for r in rs {
                by_media.insert(r.get(0), r.get(1));
            }
        }
        let mut products: Vec<uuid::Uuid> = Vec::new();
        for r in rows {
            if !products.contains(&r.0) {
                products.push(r.0);
            }
        }
        let ps: Vec<String> = (1..=products.len()).map(|k| format!("${k}")).collect();
        let pos = products.len() + 1;
        let zero = 0i32;
        let mut refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = products.iter().map(|m| m as _).collect();
        refs.push(&zero);
        let rs = ctx
            .tx
            .query(
                &format!(
                    r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" in ({}) and "product_media"."position" = ${pos})"#,
                    ps.join(", ")
                ),
                &refs,
            )
            .await
            .map_err(db_err)?;
        for r in rs {
            covers.insert(r.get(0), r.get(1));
        }
    }
    Ok((by_media, covers))
}

/// `imagesFor` + the row shape.
async fn rows_out(ctx: &Ctx<'_>, found: &[tokio_postgres::Row]) -> R<Vec<V>> {
    let keys: Vec<(uuid::Uuid, Option<uuid::Uuid>)> = found.iter().map(|r| (r.get(1), r.get(6))).collect();
    let (by_media, covers) = image_maps(ctx, &keys).await?;
    Ok(found
        .iter()
        .map(|r| {
            let vid: uuid::Uuid = r.get(0);
            let pid: uuid::Uuid = r.get(1);
            let mid: Option<uuid::Uuid> = r.get(6);
            let on_hand: i32 = r.get(8);
            let committed: i32 = r.get(9);
            let own = mid.and_then(|m| by_media.get(&m)).filter(|u| !u.is_empty());
            let image = own.or_else(|| covers.get(&pid)).filter(|u| !u.is_empty()).cloned();
            let cover = covers.get(&pid).cloned();
            V::O(vec![
                ("variantId".into(), V::S(vid.to_string())),
                ("productId".into(), V::S(pid.to_string())),
                ("productTitle".into(), cell(r, 2)),
                ("variantTitle".into(), cell(r, 3)),
                ("sku".into(), cell(r, 4)),
                ("hiddenOnStore".into(), cell(r, 5)),
                ("costPaise".into(), cell(r, 7)),
                ("onHand".into(), V::I(on_hand as i64)),
                ("committed".into(), V::I(committed as i64)),
                ("incoming".into(), cell(r, 10)),
                ("available".into(), V::I(on_hand as i64 - committed as i64)),
                ("imageUrl".into(), image.map(V::S).unwrap_or(V::Null)),
                ("productImageUrl".into(), cover.map(V::S).unwrap_or(V::Null)),
            ])
        })
        .collect())
}

/// `inventory.list` (`listInventory`).
pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    list_q(ctx, inv_query(&i, true)?).await
}

/// `inventory.exportRows`: `listInventory({ ...input, group: 'variant', page: 1, perPage: 5000 }).rows`.
pub async fn export_rows(ctx: &Ctx<'_>, i: In) -> R<V> {
    let mut q = inv_query(&i, false)?;
    q.group = Some("variant".into());
    super::heavy::heavy(ctx, "export").await?;
    let out = list_q(ctx, q).await?;
    match out {
        V::O(fields) => Ok(fields.into_iter().find(|(k, _)| k == "rows").map(|(_, v)| v).unwrap_or(V::A(vec![]))),
        other => Ok(other),
    }
}

async fn list_q(ctx: &Ctx<'_>, q: InvQuery) -> R<V> {
    let low = threshold(ctx).await?;
    let mut s = Sql::default();
    s.p(q.loc);
    let w = base_where(&mut s, &q, low);
    let off = (q.page - 1) * q.per;
    if q.group.as_deref() == Some("product") {
        let mut s2 = Sql::default();
        s2.p(q.loc);
        let w2 = base_where(&mut s2, &q, low);
        let lim = s2.p(q.per);
        let off_p = s2.p(off);
        let products = ctx
            .tx
            .query(
                &format!(r#"select distinct "product"."id", "product"."title" {FROM} where {w2} order by "product"."title" asc, "product"."id" asc limit {lim} offset {off_p}"#),
                &s2.refs(),
            )
            .await
            .map_err(db_err)?;
        let total: i64 = ctx
            .tx
            .query_one(&format!(r#"select count(distinct "product"."id") {FROM} where {w}"#), &s.refs())
            .await
            .map_err(db_err)?
            .get(0);
        if products.is_empty() {
            return Ok(V::obj().set("rows", V::A(vec![])).set("total", total).build());
        }
        let ids: Vec<uuid::Uuid> = products.iter().map(|r| r.get(0)).collect();
        let ps: Vec<String> = ids.iter().map(|x| s.p(*x)).collect();
        let found = ctx
            .tx
            .query(
                &format!(
                    r#"select {ROW_COLS} {FROM} where ({w} and "product"."id" in ({})) order by "product"."title" asc, "product"."id" asc, "variant"."position" asc"#,
                    ps.join(", ")
                ),
                &s.refs(),
            )
            .await
            .map_err(db_err)?;
        let rows = rows_out(ctx, &found).await?;
        return Ok(V::obj().set("rows", V::A(rows)).set("total", total).build());
    }
    let order = match q.sort.as_deref() {
        Some("available_asc") => format!(r#"{AVAILABLE} asc, "product"."title" asc"#),
        Some("available_desc") => format!(r#"{AVAILABLE} desc, "product"."title" asc"#),
        _ => r#""product"."title" asc, "variant"."position" asc"#.to_string(),
    };
    let mut s2 = Sql::default();
    s2.p(q.loc);
    let w2 = base_where(&mut s2, &q, low);
    let lim = s2.p(q.per);
    let off_p = s2.p(off);
    let found = ctx
        .tx
        .query(&format!(r#"select {ROW_COLS} {FROM} where {w2} order by {order} limit {lim} offset {off_p}"#), &s2.refs())
        .await
        .map_err(db_err)?;
    let total: i64 = ctx
        .tx
        .query_one(&format!(r#"select count(*) {FROM} where {w}"#), &s.refs())
        .await
        .map_err(db_err)?
        .get(0);
    let rows = rows_out(ctx, &found).await?;
    Ok(V::obj().set("rows", V::A(rows)).set("total", total).build())
}
