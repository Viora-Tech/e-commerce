//! Markets › Catalogs writes (unswept, 26 Dec): add, change and delete a catalog, include or
//! exclude products from its table, the table's page of products and prices (a read TS logs as a
//! change), and matching a price CSV to variants (a read in TS's list: no activity row).
//!
//! `CatalogError` keeps its words: not found is NOT_FOUND, every other refusal BAD_REQUEST.
use super::kit_writes_a::{back, is_uuid, parse_in, s_at};
use super::kit_writes_apps9::ordered_ids;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use std::collections::HashSet;
use uuid::Uuid;

fn not_found() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Catalog not found"))
}

fn invalid(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn ids_at(v: &Value, k: &str) -> R<Option<Vec<Uuid>>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x.as_str() {
                Some(s) if is_uuid(s) => s.parse().map_err(|_| back("input: uuid")),
                _ => Err(back(format!("input: {k}"))),
            })
            .collect::<R<Vec<Uuid>>>()
            .map(Some),
        Some(_) => Err(back(format!("input: {k}"))),
    }
}

fn dedupe(xs: Vec<Uuid>) -> Vec<Uuid> {
    let mut seen = HashSet::new();
    xs.into_iter().filter(|x| seen.insert(*x)).collect()
}

#[derive(Clone)]
struct Price {
    variant: Uuid,
    currency: String,
    amount: i64,
    compare: Option<i64>,
}

fn prices_at(v: &Value) -> R<Option<Vec<Price>>> {
    let Some(a) = v.get("prices").filter(|p| !p.is_null()) else { return Ok(None) };
    let a = a.as_array().ok_or_else(|| back("input: prices"))?;
    a.iter()
        .map(|p| {
            let variant = s_at(p, "variantId").filter(|s| is_uuid(s)).and_then(|s| s.parse().ok()).ok_or_else(|| back("input: variantId"))?;
            let currency = s_at(p, "currency").ok_or_else(|| back("input: currency"))?.to_string();
            let amount = p.get("amountMinor").and_then(Value::as_i64).ok_or_else(|| back("input: amountMinor"))?;
            let compare = match p.get("compareAtMinor") {
                None | Some(Value::Null) => None,
                Some(c) => Some(c.as_i64().ok_or_else(|| back("input: compareAtMinor"))?),
            };
            Ok(Price { variant, currency, amount, compare })
        })
        .collect::<R<Vec<_>>>()
        .map(Some)
}

struct Draft {
    name: String,
    status: String,
    scope: String,
    adjustment: i64,
    include_compare_at: bool,
    products: Vec<Uuid>,
    collections: Vec<Uuid>,
    prices: Vec<Price>,
    markets: Vec<Uuid>,
}

/// `checkDraft`: ids once each, every one the store's own; prices once per variant and currency
/// (the last one sent wins, in the first one's place).
async fn check_draft(ctx: &Ctx<'_>, mut d: Draft, priced: &HashSet<Uuid>) -> R<Draft> {
    d.products = dedupe(std::mem::take(&mut d.products));
    d.collections = dedupe(std::mem::take(&mut d.collections));
    d.markets = dedupe(std::mem::take(&mut d.markets));
    let mut prices: Vec<Price> = Vec::new();
    for p in std::mem::take(&mut d.prices) {
        match prices.iter_mut().find(|q| q.variant == p.variant && q.currency == p.currency) {
            Some(q) => *q = p,
            None => prices.push(p),
        }
    }
    if prices.iter().any(|p| p.compare.is_some_and(|c| c <= p.amount)) {
        return Err(invalid("A compare-at price must be higher than its price"));
    }
    let count = |n: Option<tokio_postgres::Row>| -> i64 { n.map(|r| r.get::<_, i64>(0)).unwrap_or(0) };
    if !d.products.is_empty() {
        let n = count(query_opt_c(ctx, r#"select count(*) from "product" where "product"."id" = any($1)"#, &[&d.products]).await?);
        if n != d.products.len() as i64 {
            return Err(invalid("One of the chosen products no longer exists"));
        }
    }
    if !d.collections.is_empty() {
        let n = count(query_opt_c(ctx, r#"select count(*) from "collection" where "collection"."id" = any($1)"#, &[&d.collections]).await?);
        if n != d.collections.len() as i64 {
            return Err(invalid("One of the chosen collections no longer exists"));
        }
    }
    let newly: Vec<Uuid> = dedupe(prices.iter().map(|p| p.variant).collect()).into_iter().filter(|v| !priced.contains(v)).collect();
    if !newly.is_empty() {
        let n = count(query_opt_c(ctx, r#"select count(*) from "variant" where ("variant"."id" = any($1) and "variant"."archived_at" is null)"#, &[&newly]).await?);
        if n != newly.len() as i64 {
            return Err(invalid("One of the variants with a fixed price no longer exists"));
        }
    }
    let markets = if d.markets.is_empty() {
        Vec::new()
    } else {
        query_c(ctx, r#"select "id", "name", "currency" from "market" where "market"."id" = any($1)"#, &[&d.markets]).await?
    };
    if markets.len() != d.markets.len() {
        return Err(invalid("One of the markets no longer exists"));
    }
    let rupee: Vec<String> = markets.iter().filter(|m| m.get::<_, String>(2) == "INR").map(|m| m.get::<_, String>(1)).collect();
    if rupee.len() > 1 {
        return Err(back("two rupee markets (TS names whichever comes first)"));
    }
    if let Some(name) = rupee.first() {
        if d.adjustment != 0 || !d.include_compare_at || prices.iter().any(|p| p.currency == "INR") {
            return Err(invalid(&format!(
                "{name} sells in rupees, where checkout charges each product's own price. Change the price on the product, or leave this catalog's prices as they are."
            )));
        }
    }
    d.prices = prices;
    Ok(d)
}

#[derive(Default)]
struct Parts {
    products: bool,
    collections: bool,
    prices: bool,
    markets: bool,
}

/// `writeParts`: replaces the parts named.
async fn write_parts(ctx: &Ctx<'_>, id: &Uuid, d: &Draft, parts: &Parts) -> R<()> {
    let store = ctx.scope.member.store_id;
    if parts.products {
        exec_c(ctx, r#"delete from "catalog_product" where "catalog_product"."catalog_id" = $1"#, &[id]).await?;
        if !d.products.is_empty() {
            let ids = ordered_ids(ctx, d.products.len()).await?;
            exec_c(
                ctx,
                r#"insert into "catalog_product" ("id", "store_id", "catalog_id", "product_id") select m.id, $1, $2, m.pid from unnest($3::uuid[], $4::uuid[]) with ordinality as m(id, pid, n) order by m.n"#,
                &[&store, id, &ids, &d.products],
            )
            .await?;
        }
    }
    if parts.collections {
        exec_c(ctx, r#"delete from "catalog_collection" where "catalog_collection"."catalog_id" = $1"#, &[id]).await?;
        if !d.collections.is_empty() {
            let ids = ordered_ids(ctx, d.collections.len()).await?;
            exec_c(
                ctx,
                r#"insert into "catalog_collection" ("id", "store_id", "catalog_id", "collection_id") select m.id, $1, $2, m.cid from unnest($3::uuid[], $4::uuid[]) with ordinality as m(id, cid, n) order by m.n"#,
                &[&store, id, &ids, &d.collections],
            )
            .await?;
        }
    }
    if parts.prices {
        exec_c(ctx, r#"delete from "catalog_price" where "catalog_price"."catalog_id" = $1"#, &[id]).await?;
        if !d.prices.is_empty() {
            let ids = ordered_ids(ctx, d.prices.len()).await?;
            let vs: Vec<Uuid> = d.prices.iter().map(|p| p.variant).collect();
            let cs: Vec<&str> = d.prices.iter().map(|p| p.currency.as_str()).collect();
            let am: Vec<i64> = d.prices.iter().map(|p| p.amount).collect();
            let co: Vec<Option<i64>> = d.prices.iter().map(|p| p.compare).collect();
            exec_c(
                ctx,
                r#"insert into "catalog_price" ("id", "store_id", "catalog_id", "variant_id", "currency", "amount_minor", "compare_at_minor") select m.id, $1, $2, m.v, m.c, m.a, m.k from unnest($3::uuid[], $4::uuid[], $5::text[], $6::int8[], $7::int8[]) with ordinality as m(id, v, c, a, k, n) order by m.n"#,
                &[&store, id, &ids, &vs, &cs, &am, &co],
            )
            .await?;
        }
    }
    if parts.markets {
        exec_c(
            ctx,
            r#"update "market" set "catalog_id" = null where ("market"."catalog_id" = $1 and (cardinality($2::uuid[]) = 0 or "market"."id" <> all($2)))"#,
            &[id, &d.markets],
        )
        .await?;
        if !d.markets.is_empty() {
            exec_c(ctx, r#"update "market" set "catalog_id" = $1 where "market"."id" = any($2)"#, &[id, &d.markets]).await?;
        }
    }
    Ok(())
}

async fn view(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    super::kit_batch3::catalog_get(ctx, In::new(json!({ "id": id.to_string() }))).await
}

fn str_at(v: &Value, k: &str) -> R<String> {
    s_at(v, k).map(str::to_string).ok_or_else(|| back(format!("input: {k}")))
}

/// `catalogs.create` (`createCatalog`): the catalog, its parts, the markets that sell from it.
pub async fn catalog_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_create"), &i)?;
    let d = Draft {
        name: str_at(&input, "name")?,
        status: str_at(&input, "status")?,
        scope: str_at(&input, "scope")?,
        adjustment: input.get("priceAdjustmentBp").and_then(Value::as_i64).ok_or_else(|| back("input: priceAdjustmentBp"))?,
        include_compare_at: input.get("includeCompareAt").and_then(Value::as_bool).ok_or_else(|| back("input: includeCompareAt"))?,
        products: ids_at(&input, "productIds")?.unwrap_or_default(),
        collections: ids_at(&input, "collectionIds")?.unwrap_or_default(),
        prices: prices_at(&input)?.unwrap_or_default(),
        markets: ids_at(&input, "marketIds")?.unwrap_or_default(),
    };
    let d = check_draft(ctx, d, &HashSet::new()).await?;
    let row = query_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "catalog" ("id", "store_id", "name", "status", "scope", "price_adjustment_bp", "include_compare_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5::int, $6) returning "id""#),
        &[&ctx.scope.member.store_id, &d.name, &d.status, &d.scope, &(d.adjustment as i32), &d.include_compare_at],
    )
    .await?;
    let id: Uuid = row.first().map(|r| r.get(0)).ok_or_else(|| back("catalog insert returned nothing"))?;
    write_parts(ctx, &id, &d, &Parts { products: true, collections: true, prices: true, markets: true }).await?;
    let out = view(ctx, &id).await?;
    record_change(ctx, "catalogs.create", &i, &out).await;
    Ok(out)
}

fn arr<'a>(v: &'a V, k: &str) -> Vec<&'a V> {
    match v {
        V::O(fs) => match fs.iter().find(|(n, _)| n == k) {
            Some((_, V::A(a))) => a.iter().collect(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    }
}

fn field<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(fs) => fs.iter().find(|(n, _)| n == k).map(|(_, x)| x),
        _ => None,
    }
}

fn v_str(v: Option<&V>) -> R<String> {
    match v {
        Some(V::S(s)) => Ok(s.clone()),
        _ => Err(back("catalog view field")),
    }
}

fn v_int(v: Option<&V>) -> R<i64> {
    match v {
        Some(V::I(n)) => Ok(*n),
        Some(V::F(f)) if f.fract() == 0.0 => Ok(*f as i64),
        _ => Err(back("catalog view number")),
    }
}

/// `catalogs.update` (`updateCatalog`): only the parts sent are replaced.
pub async fn catalog_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_update"), &i)?;
    let id: Uuid = super::kit_writes_d::uid_at(&input, "id")?;
    let current = view(ctx, &id).await?;
    let ids_of = |k: &str| -> R<Vec<Uuid>> { arr(&current, k).iter().map(|x| v_str(Some(x))?.parse().map_err(|_| back("catalog view id"))).collect() };
    let cur_prices: Vec<Price> = arr(&current, "prices")
        .iter()
        .map(|p| {
            Ok(Price {
                variant: v_str(field(p, "variantId"))?.parse().map_err(|_| back("catalog view id"))?,
                currency: v_str(field(p, "currency"))?,
                amount: v_int(field(p, "amountMinor"))?,
                compare: match field(p, "compareAtMinor") {
                    None | Some(V::Null) => None,
                    x => Some(v_int(x)?),
                },
            })
        })
        .collect::<R<Vec<_>>>()?;
    let priced: HashSet<Uuid> = cur_prices.iter().map(|p| p.variant).collect();
    let cur_markets: Vec<Uuid> = arr(&current, "markets").iter().map(|m| v_str(field(m, "id"))?.parse().map_err(|_| back("catalog view id"))).collect::<R<Vec<_>>>()?;
    let sent = |k: &str| input.get(k).is_some_and(|v| !v.is_null());
    let parts = Parts { products: sent("productIds"), collections: sent("collectionIds"), prices: sent("prices"), markets: sent("marketIds") };
    let pick_s = |k: &str| -> R<String> { if sent(k) { str_at(&input, k) } else { v_str(field(&current, k)) } };
    let d = Draft {
        name: pick_s("name")?,
        status: pick_s("status")?,
        scope: pick_s("scope")?,
        adjustment: if sent("priceAdjustmentBp") { input.get("priceAdjustmentBp").and_then(Value::as_i64).ok_or_else(|| back("input: priceAdjustmentBp"))? } else { v_int(field(&current, "priceAdjustmentBp"))? },
        include_compare_at: if sent("includeCompareAt") {
            input.get("includeCompareAt").and_then(Value::as_bool).ok_or_else(|| back("input: includeCompareAt"))?
        } else {
            matches!(field(&current, "includeCompareAt"), Some(V::Bool(true)))
        },
        products: match ids_at(&input, "productIds")? { Some(x) => x, None => ids_of("productIds")? },
        collections: match ids_at(&input, "collectionIds")? { Some(x) => x, None => ids_of("collectionIds")? },
        prices: prices_at(&input)?.unwrap_or(cur_prices),
        markets: ids_at(&input, "marketIds")?.unwrap_or(cur_markets),
    };
    let d = check_draft(ctx, d, &priced).await?;
    exec_c(
        ctx,
        r#"update "catalog" set "name" = $2, "status" = $3, "scope" = $4, "price_adjustment_bp" = $5::int, "include_compare_at" = $6 where "catalog"."id" = $1"#,
        &[&id, &d.name, &d.status, &d.scope, &(d.adjustment as i32), &d.include_compare_at],
    )
    .await?;
    write_parts(ctx, &id, &d, &parts).await?;
    let out = view(ctx, &id).await?;
    record_change(ctx, "catalogs.update", &i, &out).await;
    Ok(out)
}

/// `catalogs.delete` (`deleteCatalog`): its markets sell every product at their own prices again.
pub async fn catalog_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_id"), &i)?;
    let id: Uuid = super::kit_writes_d::uid_at(&input, "id")?;
    let gone = query_c(ctx, r#"delete from "catalog" where "catalog"."id" = $1 returning "id""#, &[&id]).await?;
    if gone.is_empty() {
        return Err(not_found());
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "catalogs.delete", &i, &out).await;
    Ok(out)
}

/// `catalogs.setProducts` (`setCatalogProducts`): include products, or exclude them from the
/// table. Excluding from an "All products" catalog hands back: TS lists every other product
/// with fresh random ids in one statement, so their order in the answer is not fixed.
pub async fn catalog_set_products(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_set_products"), &i)?;
    let id: Uuid = super::kit_writes_d::uid_at(&input, "id")?;
    let ids = dedupe(ids_at(&input, "productIds")?.unwrap_or_default());
    let included = input.get("included").and_then(Value::as_bool).ok_or_else(|| back("input: included"))?;
    let Some(row) = query_opt_c(ctx, r#"select "scope" from "catalog" where "catalog"."id" = $1"#, &[&id]).await? else {
        return Err(not_found());
    };
    let scope: String = row.get(0);
    let known = query_c(ctx, r#"select "id" from "product" where "product"."id" = any($1)"#, &[&ids]).await?;
    if known.len() != ids.len() {
        return Err(invalid("One of the chosen products no longer exists"));
    }
    if included {
        if scope == "chosen" {
            let new_ids = ordered_ids(ctx, ids.len()).await?;
            exec_c(
                ctx,
                r#"insert into "catalog_product" ("id", "store_id", "catalog_id", "product_id") select m.id, $1, $2, m.pid from unnest($3::uuid[], $4::uuid[]) with ordinality as m(id, pid, n) order by m.n on conflict do nothing"#,
                &[&ctx.scope.member.store_id, &id, &new_ids, &ids],
            )
            .await?;
        }
    } else if scope == "all" {
        return Err(back("excluding from an All products catalog (TS row order is random)"));
    } else {
        let via = query_c(
            ctx,
            r#"select "product"."title" from "catalog_collection" inner join "collection_product" on "collection_product"."collection_id" = "catalog_collection"."collection_id" inner join "product" on "product"."id" = "collection_product"."product_id" where ("catalog_collection"."catalog_id" = $1 and "product"."id" = any($2)) limit 2"#,
            &[&id, &ids],
        )
        .await?;
        if let Some(first) = via.first() {
            let t: String = first.get(0);
            if via.iter().any(|r| r.get::<_, String>(0) != t) {
                return Err(back("several products come through a collection (TS names any one)"));
            }
            return Err(invalid(&format!("{t} is in this catalog through a collection. Remove the collection under Products to exclude it.")));
        }
        exec_c(ctx, r#"delete from "catalog_product" where ("catalog_product"."catalog_id" = $1 and "catalog_product"."product_id" = any($2))"#, &[&id, &ids]).await?;
    }
    let out = view(ctx, &id).await?;
    record_change(ctx, "catalogs.setProducts", &i, &out).await;
    Ok(out)
}

const CHOSEN: &str = r#"(select cp.product_id from "catalog_product" cp where cp.catalog_id = $1 union select col.product_id from "catalog_collection" cc join "collection_product" col on col.collection_id = cc.collection_id where cc.catalog_id = $1)"#;

/// `catalogs.productPrices` (`catalogProductPrices`): one page of the products the catalog
/// includes or leaves out, each with its variants' own prices, and the filter menus' values.
pub async fn catalog_product_prices(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_product_prices"), &i)?;
    let id: Uuid = super::kit_writes_d::uid_at(&input, "id")?;
    let Some(row) = query_opt_c(ctx, r#"select "scope" from "catalog" where "catalog"."id" = $1"#, &[&id]).await? else {
        return Err(not_found());
    };
    let all = row.get::<_, String>(0) == "all";
    let tab = match s_at(&input, "tab") {
        Some(t) => t.to_string(),
        None => if input.get("included").and_then(Value::as_bool) == Some(false) { "excluded".into() } else { "included".into() },
    };
    let in_catalog = if all { "true".to_string() } else { format!(r#""product"."id" in {CHOSEN}"#) };
    let membership = match (tab.as_str(), all) {
        ("all", _) | ("included", true) => "true".to_string(),
        (_, true) => "false".to_string(),
        ("included", false) => format!(r#""product"."id" in {CHOSEN}"#),
        _ => format!(r#""product"."id" not in {CHOSEN}"#),
    };
    let opt = |k: &str| s_at(&input, k).filter(|s| !s.is_empty()).map(str::to_string);
    let search = opt("search").map(|s| format!("%{s}%"));
    let (vendor, ptype, tag) = (opt("vendor"), opt("productType"), opt("tag"));
    let filter = format!(
        r#""product"."status" = 'active' and "product"."is_system_test" = false and {membership} and ($2::text is null or "product"."title" ilike $2) and ($3::text is null or "product"."vendor" = $3) and ($4::text is null or "product"."product_type" = $4) and ($5::text is null or $5 = any("product"."tags"))"#
    );
    // rust-api-ok: filter and in_catalog are built from fixed fragments; values are bound
    let total: i64 = query_c(ctx, &format!(r#"select count(*) from "product" where ({filter}) and $1::uuid is not null"#), &[&id, &search, &vendor, &ptype, &tag]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let live = r#""product"."status" = 'active' and "product"."is_system_test" = false"#;
    let facet = |sql: String| async move { query_c(ctx, &sql, &[]).await.map(|rows| V::A(rows.iter().filter_map(|r| r.get::<_, Option<String>>(0)).filter(|s| !s.is_empty()).map(V::S).collect())) };
    // rust-api-ok: live is a fixed fragment
    let vendors = facet(format!(r#"select distinct "product"."vendor" from "product" where ({live} and "product"."vendor" is not null and "product"."vendor" <> '') order by "product"."vendor" asc limit 200"#)).await?;
    // rust-api-ok: live is a fixed fragment
    let types = facet(format!(r#"select distinct "product"."product_type" from "product" where ({live} and "product"."product_type" is not null and "product"."product_type" <> '') order by "product"."product_type" asc limit 200"#)).await?;
    // rust-api-ok: live is a fixed fragment
    let tags = facet(format!(r#"select distinct unnest("product"."tags") from "product" where {live} order by 1 limit 200"#)).await?;
    let facets = V::obj().set("vendors", vendors).set("types", types).set("tags", tags).build();
    let desc = s_at(&input, "sort") == Some("title-desc");
    let per_page = input.get("perPage").and_then(Value::as_i64).unwrap_or(20);
    let page = input.get("page").and_then(Value::as_i64).unwrap_or(1);
    let offset = (page - 1).saturating_mul(per_page);
    let order = if desc { "desc" } else { "asc" };
    let products = query_c(
        ctx,
        // rust-api-ok: fixed fragments only; values are bound
        &format!(r#"select "product"."id", "product"."title", ({in_catalog}) from "product" where ({filter}) order by "product"."title" {order}, "product"."id" asc limit $6 offset $7"#),
        &[&id, &search, &vendor, &ptype, &tag, &per_page, &offset],
    )
    .await?;
    let ids: Vec<Uuid> = products.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        let out = V::obj().set("rows", V::A(vec![])).set("total", total).set("facets", facets).build();
        record_change(ctx, "catalogs.productPrices", &i, &out).await;
        return Ok(out);
    }
    let variants = query_c(
        ctx,
        r#"select "product_id", "id"::text, "title", "sku", "price_paise"::int8, "mrp_paise"::int8, "position"::int8 from "variant" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null) order by "variant"."position" asc"#,
        &[&ids],
    )
    .await?;
    let images = query_c(
        ctx,
        r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" = any($1) and "product_media"."position" = 0)"#,
        &[&ids],
    )
    .await?;
    let mut rows = Vec::new();
    for p in &products {
        let pid: Uuid = p.get(0);
        let imgs: Vec<String> = images.iter().filter(|r| r.get::<_, Uuid>(0) == pid).map(|r| r.get::<_, String>(1)).collect();
        if imgs.len() > 1 && imgs.iter().any(|u| *u != imgs[0]) {
            return Err(back("two first pictures on one product (TS picks either)"));
        }
        let mine: Vec<&tokio_postgres::Row> = variants.iter().filter(|v| v.get::<_, Uuid>(0) == pid).collect();
        let pos: Vec<i64> = mine.iter().map(|v| v.get(6)).collect();
        if pos.windows(2).any(|w| w[0] == w[1]) {
            return Err(back("two variants share a position (TS order is not fixed)"));
        }
        let vs = mine
            .iter()
            .map(|v| {
                V::obj()
                    .set("variantId", v.get::<_, String>(1))
                    .set("title", super::cell(v, 2))
                    .set("sku", super::cell(v, 3))
                    .set("pricePaise", super::cell(v, 4))
                    .set("mrpPaise", super::cell(v, 5))
                    .build()
            })
            .collect();
        rows.push(
            V::obj()
                .set("productId", pid.to_string())
                .set("title", super::cell(p, 1))
                .set("included", p.get::<_, Option<bool>>(2).unwrap_or(false))
                .set("imageUrl", V::from(imgs.first().cloned()))
                .set("variants", V::A(vs))
                .build(),
        );
    }
    let out = V::obj().set("total", total).set("facets", facets).set("rows", V::A(rows)).build();
    record_change(ctx, "catalogs.productPrices", &i, &out).await;
    Ok(out)
}

fn minor_digits(currency: &str) -> u32 {
    match currency {
        "KWD" | "OMR" | "BHD" => 3,
        "JPY" => 0,
        _ => 2,
    }
}

enum Minor {
    Blank,
    Bad,
    Amount(f64),
}

/// `minorOf`: blank, not a number above zero, or the amount in minor units.
fn minor_of(text: &str, digits: u32) -> Minor {
    let t: String = text.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == '-').collect();
    if t.is_empty() {
        return Minor::Blank;
    }
    // JS `Number` of digits, dots and minus signs: Rust's parse agrees ("1." and ".5" are numbers,
    // "-" and "1.2.3" are not).
    match t.parse::<f64>() {
        Ok(n) if n.is_finite() && n > 0.0 => Minor::Amount((n * 10f64.powi(digits as i32)).round()),
        _ => Minor::Bad,
    }
}

fn lower(s: &str) -> String {
    s.to_lowercase()
}

/// `catalogs.matchPriceCsv` (`matchCatalogPriceCsv`): matches a catalog price CSV's rows to
/// variants by SKU, else by handle and variant title. Writes nothing.
pub async fn catalog_match_price_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_catalog_match_price_csv"), &i)?;
    let id: Uuid = super::kit_writes_d::uid_at(&input, "id")?;
    if query_opt_c(ctx, r#"select "id" from "catalog" where "catalog"."id" = $1"#, &[&id]).await?.is_none() {
        return Err(not_found());
    }
    let currencies: Vec<String> = input.get("currencies").and_then(Value::as_array).map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let csv = s_at(&input, "csv").unwrap_or_default();
    let trim = super::ai_client::js_trim;
    let all = super::kit_writes_apps7::parse_csv(csv);
    let empty = |problems: Vec<V>| V::obj().set("prices", V::A(vec![])).set("cleared", V::A(vec![])).set("problems", V::A(problems)).build();
    let problem = |line: i64, msg: &str| V::obj().set("line", line).set("message", msg).build();
    let Some((head, body)) = all.split_first() else {
        return Ok(empty(vec![problem(1, "The file is empty")]));
    };
    let col = |name: &str| -> Option<usize> { head.iter().position(|h| lower(trim(h)) == lower(name)) };
    let (c_handle, c_variant, c_sku, c_price, c_compare, c_currency) = (col("Handle"), col("Variant title"), col("Variant SKU"), col("Price"), col("Compare-at price"), col("Currency"));
    if c_price.is_none() || (c_sku.is_none() && c_handle.is_none()) {
        return Ok(empty(vec![problem(1, "The file needs a Price column and a Handle or Variant SKU column")]));
    }
    if body.len() > 20_000 {
        return Ok(empty(vec![problem(1, "Import at most 20000 rows at a time")]));
    }
    let variants = query_c(
        ctx,
        r#"select "variant"."id", "variant"."title", "variant"."sku", "product"."handle", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("product"."is_system_test" = false and "variant"."archived_at" is null)"#,
        &[],
    )
    .await?;
    struct Vr {
        id: Uuid,
        title: String,
        sku: Option<String>,
        handle: String,
        product: String,
    }
    let vs: Vec<Vr> = variants.iter().map(|r| Vr { id: r.get(0), title: r.get::<_, Option<String>>(1).unwrap_or_default(), sku: r.get(2), handle: r.get(3), product: r.get(4) }).collect();
    let only = if currencies.len() == 1 { Some(currencies[0].clone()) } else { None };
    let mut seen: HashSet<String> = HashSet::new();
    let (mut prices, mut cleared, mut problems) = (Vec::new(), Vec::new(), Vec::new());
    for (n, cells) in body.iter().enumerate() {
        let line = n as i64 + 2;
        let cell = |k: Option<usize>| -> String { k.and_then(|k| cells.get(k)).map(|c| trim(c).to_string()).unwrap_or_default() };
        let sku = cell(c_sku);
        let sku_hits: Vec<&Vr> = if sku.is_empty() { Vec::new() } else { vs.iter().filter(|v| v.sku.as_deref().is_some_and(|s| !s.is_empty() && lower(s) == lower(&sku))).collect() };
        let handle = lower(&cell(c_handle));
        let handle_hits: Vec<&Vr> = vs.iter().filter(|v| lower(&v.handle) == handle).collect();
        let v = if sku_hits.len() == 1 {
            Some(sku_hits[0])
        } else if handle_hits.len() == 1 {
            Some(handle_hits[0])
        } else {
            let want = lower(&cell(c_variant));
            let found: Vec<&&Vr> = handle_hits.iter().filter(|h| lower(&h.title) == want).collect();
            if found.len() > 1 {
                return Err(back("two variants of a product share a title (TS takes either)"));
            }
            found.first().map(|v| **v)
        };
        let Some(v) = v else {
            problems.push(problem(line, "No variant matches this row’s SKU or handle"));
            continue;
        };
        let typed = cell(c_currency).to_uppercase();
        let currency = if typed.is_empty() { only.clone() } else { Some(typed) };
        let Some(currency) = currency else {
            problems.push(problem(line, &format!("Fill in the Currency column: {}", currencies.join(", "))));
            continue;
        };
        if !currencies.contains(&currency) {
            problems.push(problem(line, &format!("No market in this catalog uses {currency}")));
            continue;
        }
        if !seen.insert(format!("{}:{currency}", v.id)) {
            problems.push(problem(line, "This variant is on an earlier row too"));
            continue;
        }
        let digits = minor_digits(&currency);
        let amount = minor_of(&cell(c_price), digits);
        let compare = minor_of(&cell(c_compare), digits);
        let amount = match amount {
            Minor::Blank => {
                cleared.push(V::obj().set("variantId", v.id.to_string()).set("currency", currency).build());
                continue;
            }
            Minor::Bad => None,
            Minor::Amount(a) => Some(a),
        };
        let (Some(amount), false) = (amount, matches!(compare, Minor::Bad)) else {
            problems.push(problem(line, "Type prices as numbers above zero"));
            continue;
        };
        let compare = if let Minor::Amount(c) = compare { Some(c) } else { None };
        if compare.is_some_and(|c| c <= amount) {
            problems.push(problem(line, "A compare-at price must be higher than its price"));
            continue;
        }
        let label = if !v.title.is_empty() && v.title != "Default" { format!("{} · {}", v.product, v.title) } else { v.product.clone() };
        prices.push(
            V::obj()
                .set("variantId", v.id.to_string())
                .set("currency", currency)
                .set("label", label)
                .set("amountMinor", V::F(amount))
                .set("compareAtMinor", compare.map(V::F).unwrap_or(V::Null))
                .build(),
        );
    }
    Ok(V::obj().set("prices", V::A(prices)).set("cleared", V::A(cleared)).set("problems", V::A(problems)).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amounts() {
        assert!(matches!(minor_of("", 2), Minor::Blank));
        assert!(matches!(minor_of("₹1,299.50", 2), Minor::Amount(a) if a == 129950.0));
        assert!(matches!(minor_of("-5", 2), Minor::Bad));
        assert!(matches!(minor_of("1.2.3", 2), Minor::Bad));
        assert!(matches!(minor_of("12", 0), Minor::Amount(a) if a == 12.0));
    }
}
