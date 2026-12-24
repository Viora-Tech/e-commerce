//! Product recommendations: what Shopify's `/recommendations/products` and the Liquid
//! `recommendations` object show next to a product, as Next answers them (`relatedProducts` in
//! core theme-import/data.ts, `relatedProductIds` in related.ts, picks from
//! discovery/recommendations.ts). For `related`: the merchant's picks (our Search & discovery
//! app, else the ones a Shopify import kept in the product's extra fields), then products sharing
//! a collection, then its type, brand or tags, then the store's best sellers. For
//! `complementary`: the picks only, falling back to the related row when none is in stock.
//! Published and in stock only, never the product itself, at most 10.
use super::db::Tx;
use super::drops::key_from_name;
use super::model::ProductData;
use super::pricing::MarketPricing;
use super::products::load_products;
use super::source;
use super::AnyErr;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Shopify allows 1 to 10 recommendations per request.
pub const MAX_RECOMMENDATIONS: i64 = 10;
/// How many candidates to read before sold-out ones are dropped.
const POOL: i64 = 120;

/// `wanted`: 1 to 10, 4 when the theme sent none (or 0).
pub fn wanted(limit: i64) -> usize {
    let l = if limit == 0 { 4 } else { limit };
    l.clamp(1, MAX_RECOMMENDATIONS) as usize
}

/// `pickedRecommendationIdsFor`: the merchant's picks for one intent, in order (active only).
async fn own_picks(tx: &Tx<'_>, product: Uuid, intent: &str) -> Result<Vec<Uuid>, AnyErr> {
    let intent = intent.to_string();
    Ok(tx
        .query(
            "select r.recommended_id from product_recommendation r inner join product p on p.id = r.recommended_id \
             where r.product_id = $1 and r.intent = $2 and p.status = 'active' order by r.position asc",
            &[&product, &intent],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect())
}

/// `pickedRecommendationIds`: the picks a Shopify import kept in the product's extra fields.
fn field_picks(fields: &[super::model::MetafieldData], intent: &str) -> Vec<Uuid> {
    let ns = key_from_name("shopify--discovery--product_recommendation");
    let key = if intent == "complementary" { "complementary_products" } else { "related_products" };
    let Some(f) = fields.iter().find(|f| f.namespace == ns && f.field.key == key) else { return vec![] };
    let values: Vec<&Value> = match &f.field.value {
        Value::Array(a) => a.iter().collect(),
        Value::Null => vec![],
        v => vec![v],
    };
    let mut out: Vec<Uuid> = vec![];
    for v in values {
        if v.get("kind").and_then(Value::as_str) == Some("product") {
            if let Some(id) = v.get("id").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok()) {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
    }
    out
}

/// `rankRelated`: sharing collections first (more first), then a matching type and brand, then
/// more shared tags; ties keep the newest-first order they came in.
fn rank(base: (&str, &str, &[String]), candidates: &[(Uuid, String, String, Vec<String>, i64)]) -> Vec<Uuid> {
    let tags: HashSet<String> = base.2.iter().map(|t| t.to_lowercase()).collect();
    let same = |a: &str, b: &str| i64::from(!a.is_empty() && a.to_lowercase() == b.to_lowercase());
    let mut scored: Vec<(Uuid, usize, i64, i64, i64)> = candidates
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let shared_tags = c.3.iter().filter(|t| tags.contains(&t.to_lowercase())).count() as i64;
            (c.0, i, c.4, same(base.0, &c.1) + same(base.1, &c.2), shared_tags)
        })
        .filter(|s| s.2 > 0 || s.3 > 0 || s.4 > 0)
        .collect();
    scored.sort_by(|a, b| {
        (b.2 > 0)
            .cmp(&(a.2 > 0))
            .then(b.2.cmp(&a.2))
            .then(b.3.cmp(&a.3))
            .then(b.4.cmp(&a.4))
            .then(a.1.cmp(&b.1))
    });
    scored.into_iter().map(|s| s.0).collect()
}

/// `bestSellerIds`: published products by units sold, newest first on a tie.
async fn best_sellers(tx: &Tx<'_>, exclude: &[Uuid]) -> Result<Vec<Uuid>, AnyErr> {
    let ex = exclude.to_vec();
    Ok(tx
        .query(
            "select p.id from product p where p.status = 'active' and not (p.id = any($1)) \
             order by (select coalesce(sum(ol.quantity), 0) from order_line ol join variant v on v.id = ol.variant_id \
               join \"order\" o on o.id = ol.order_id \
               where v.product_id = p.id and o.status not in ('draft', 'cancelled') and not o.is_test) desc, \
               p.created_at desc, p.id desc limit $2",
            &[&ex, &POOL],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect())
}

/// `relatedProductIds`: candidates best first (close matches, then best sellers).
pub async fn related_ids(tx: &Tx<'_>, product: Uuid) -> Result<Vec<Uuid>, AnyErr> {
    let base = tx.query("select product_type, vendor, tags from product where id = $1", &[&product]).await?;
    let Some(base) = base.first() else { return Ok(vec![]) };
    let kind: String = base.get::<_, Option<String>>(0).unwrap_or_default();
    let vendor: String = base.get::<_, Option<String>>(1).unwrap_or_default();
    let tags: Vec<String> = base.get::<_, Option<Vec<String>>>(2).unwrap_or_default();
    let shared: HashMap<Uuid, i64> = tx
        .query(
            "select product_id, count(*) from collection_product \
             where collection_id in (select collection_id from collection_product where product_id = $1) and product_id <> $1 \
             group by product_id",
            &[&product],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let shared_ids: Vec<Uuid> = shared.keys().copied().collect();
    let mut conds = vec![];
    if !shared_ids.is_empty() {
        conds.push("p.id = any($2)");
    }
    if !kind.is_empty() {
        conds.push("lower(p.product_type) = $3");
    }
    if !vendor.is_empty() {
        conds.push("lower(p.vendor) = $4");
    }
    if !tags.is_empty() {
        conds.push("p.tags && $5::text[]");
    }
    let rows = if conds.is_empty() {
        vec![]
    } else {
        // Every parameter is sent so the statement shape stays one per condition set.
        let sql = format!(
            "select p.id, p.product_type, p.vendor, p.tags from product p \
             where p.status = 'active' and p.id <> $1 and ({}) and $2::uuid[] is not null and $3::text is not null \
               and $4::text is not null and $5::text[] is not null \
             order by p.created_at desc limit 120",
            conds.join(" or ")
        );
        let (k, v) = (kind.to_lowercase(), vendor.to_lowercase());
        tx.query(&sql, &[&product, &shared_ids, &k, &v, &tags]).await?
    };
    let candidates: Vec<(Uuid, String, String, Vec<String>, i64)> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            (
                id,
                r.get::<_, Option<String>>(1).unwrap_or_default(),
                r.get::<_, Option<String>>(2).unwrap_or_default(),
                r.get::<_, Option<Vec<String>>>(3).unwrap_or_default(),
                shared.get(&id).copied().unwrap_or(0),
            )
        })
        .collect();
    let ranked = rank((&kind, &vendor, &tags), &candidates);
    let mut exclude = vec![product];
    exclude.extend(ranked.iter().copied());
    let sellers = best_sellers(tx, &exclude).await?;
    Ok(ranked.into_iter().chain(sellers).collect())
}

/// `firstAvailable`: the first `wanted` in-stock products of a ranked list, read a chunk (three
/// times `wanted`) at a time.
async fn first_available(
    tx: &Tx<'_>,
    ids: &[Uuid],
    wanted: usize,
    pricing: Option<&MarketPricing>,
) -> Result<Vec<ProductData>, AnyErr> {
    let chunk = (wanted * 3).max(1);
    let mut found = vec![];
    let mut at = 0;
    while at < ids.len() && found.len() < wanted {
        let end = (at + chunk).min(ids.len());
        let loaded = load_products(tx, &ids[at..end], pricing, false).await?;
        found.extend(loaded.into_iter().filter(|p| p.variants.iter().any(|v| v.available)));
        at += chunk;
    }
    found.truncate(wanted);
    Ok(found)
}

fn unique(ids: impl IntoIterator<Item = Uuid>) -> Vec<Uuid> {
    let mut seen = HashSet::new();
    ids.into_iter().filter(|i| seen.insert(*i)).collect()
}

/// `relatedProducts(productId, limit, intent)`: `intent` is `related` or `complementary`.
pub async fn related_products(
    tx: &Tx<'_>,
    product: Uuid,
    limit: i64,
    intent: &str,
    pricing: Option<&MarketPricing>,
) -> Result<Vec<ProductData>, AnyErr> {
    let wanted = wanted(limit);
    let fields = source::metafields(tx, "product", &[product]).await?.metafields.remove(&product).unwrap_or_default();
    let own_related = own_picks(tx, product, "related").await?;
    let own_complementary = own_picks(tx, product, "complementary").await?;
    let pick = |i: &str| -> Vec<Uuid> {
        let own = if i == "complementary" { &own_complementary } else { &own_related };
        let list = if own.is_empty() { field_picks(&fields, i) } else { own.clone() };
        list.into_iter().filter(|id| *id != product).collect()
    };
    if intent == "complementary" {
        let picked = first_available(tx, &pick("complementary"), wanted, pricing).await?;
        if !picked.is_empty() {
            return Ok(picked);
        }
    }
    let ids = unique(pick("related").into_iter().chain(related_ids(tx, product).await?));
    first_available(tx, &ids, wanted, pricing).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_like_typescript() {
        let id = |n: u128| Uuid::from_u128(n);
        let c = |n, t: &str, v: &str, tags: &[&str], shared| {
            (id(n), t.to_string(), v.to_string(), tags.iter().map(|s| s.to_string()).collect::<Vec<_>>(), shared)
        };
        let base_tags = vec!["Glass".to_string()];
        let got = rank(
            ("Mouse Pad", "Claw", &base_tags),
            &[c(1, "Mouse", "Other", &[], 0), c(2, "mouse pad", "", &[], 0), c(3, "", "", &["glass"], 0), c(4, "", "", &[], 2), c(5, "x", "claw", &[], 1)],
        );
        assert_eq!(got, vec![id(4), id(5), id(2), id(3)]);
        assert_eq!(wanted(0), 4);
        assert_eq!(wanted(50), 10);
        assert_eq!(wanted(-3), 1);
    }
}
