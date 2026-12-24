//! /recommendations/products(.json): ports of lib/recommendations-json.ts recommendationsParams,
//! lib/recommended-products.ts, core theme-import/data.ts relatedProducts +
//! resolveThemeProductId, theme-import/related.ts (rankRelated, firstAvailable,
//! relatedProductIds, bestSellerIds) and discovery/recommendations.ts pickedRecommendationIdsFor.
use super::load::{load_products, Loaded, Tx};
use crate::products::{param, parse_int};
use crate::AnyErr;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub struct Params {
    pub product_id: String,
    pub limit: i64,
    pub complementary: bool,
    pub section_id: String,
}

/// JS String.prototype.trim.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `s.slice(0, n)` in UTF-16 code units (a split surrogate pair is dropped whole here).
fn slice_utf16(s: &str, n: usize) -> String {
    let mut units = 0;
    let mut out = String::new();
    for c in s.chars() {
        units += c.len_utf16();
        if units > n {
            break;
        }
        out.push(c);
    }
    out
}

pub fn params(query: &str) -> Params {
    let limit = parse_int(&param(query, "limit").unwrap_or_default());
    Params {
        product_id: slice_utf16(js_trim(&param(query, "product_id").unwrap_or_default()), 64),
        limit: match limit {
            Some(l) if l.is_finite() && l > 0.0 => l.min(10.0) as i64,
            _ => 10,
        },
        complementary: param(query, "intent").as_deref() == Some("complementary"),
        section_id: js_trim(&param(query, "section_id").unwrap_or_default()).to_string(),
    }
}

/// JS Number(s) for a trimmed, non-empty string; None for NaN.
fn js_number(s: &str) -> Option<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return Some(0.0);
    }
    let radix = |p: &str, r: u32| -> Option<f64> {
        if p.is_empty() || !p.chars().all(|c| c.is_digit(r)) {
            return None;
        }
        let mut v = 0f64;
        for c in p.chars() {
            v = v * r as f64 + c.to_digit(r).unwrap() as f64;
        }
        Some(v)
    };
    let lower = t.to_ascii_lowercase();
    if let Some(h) = lower.strip_prefix("0x") {
        return radix(h, 16);
    }
    if let Some(o) = lower.strip_prefix("0o") {
        return radix(o, 8);
    }
    if let Some(b) = lower.strip_prefix("0b") {
        return radix(b, 2);
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    if body == "Infinity" {
        return Some(if t.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY });
    }
    // StrDecimalLiteral: digits [. digits] [e[+-]digits], or . digits [exp].
    let b = body.as_bytes();
    let mut i = 0;
    let int_digits = b.iter().take_while(|c| c.is_ascii_digit()).count();
    i += int_digits;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        frac_digits = b[i..].iter().take_while(|c| c.is_ascii_digit()).count();
        i += frac_digits;
    }
    if int_digits == 0 && frac_digits == 0 {
        return None;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let e = b[i..].iter().take_while(|c| c.is_ascii_digit()).count();
        if e == 0 {
            return None;
        }
        i += e;
    }
    if i != b.len() {
        return None;
    }
    t.parse::<f64>().ok()
}

/// numeric-id.ts uuidPrefixOf.
fn uuid_prefix_of(raw: &str) -> Option<String> {
    let n = js_number(raw)?;
    const MAX_SAFE: f64 = 9_007_199_254_740_991.0;
    if !(n.fract() == 0.0 && n.abs() <= MAX_SAFE) || n < 0.0 {
        return None;
    }
    let n = n as u64;
    let rand = n % 4096;
    let ms = (n - rand) / 4096 + 1_577_836_800_000;
    let hex = format!("{ms:012x}");
    Some(format!("{}-{}-7{:03x}-", &hex[0..8], &hex[8..12], rand))
}

fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// resolveThemeProductId: (the raw text as the JS code keeps it, its uuid), or None.
async fn resolve_product(tx: &Tx, raw: &str) -> Result<Option<(String, Uuid)>, AnyErr> {
    if is_uuid(raw) {
        return Ok(Some((raw.to_string(), Uuid::parse_str(raw)?)));
    }
    let Some(prefix) = uuid_prefix_of(raw) else { return Ok(None) };
    let pat = format!("{prefix}%");
    let rows = tx.query("select id from product where id::text like $1 limit 2", &[&pat]).await?;
    Ok(if rows.len() == 1 {
        let id: Uuid = rows[0].get(0);
        Some((id.to_string(), id))
    } else {
        None
    })
}

const DISCOVERY_NAMESPACE: &str = "shopify_discovery_product_recommendation";

/// loadMetafields(tx, 'product', [id]) narrowed to the Search & Discovery fields, then
/// pickedRecommendationIds: the first such field with a value left after its links resolve.
async fn metafield_picks(tx: &Tx, product: Uuid, key: &str) -> Result<Vec<String>, AnyErr> {
    let rows = tx
        .query(
            "select d.type, m.value from metafield m \
             inner join metafield_definition d on d.id = m.definition_id \
             where m.owner_type = 'product' and m.owner_id = $1 and d.storefront_access = true \
               and d.namespace = $2 and d.key = $3 \
             order by d.position asc",
            &[&product, &DISCOVERY_NAMESPACE, &key],
        )
        .await?;
    for r in rows {
        let ty: String = r.get(0);
        let value: Option<Value> = r.get(1);
        let Some(value) = value else { continue };
        if ty != "product_reference" {
            // Only product links count; any other non-empty field still wins the `find`.
            let empty = match &value {
                Value::Null => true,
                Value::String(s) => s.is_empty(),
                Value::Array(a) => a.is_empty(),
                _ => false,
            };
            if empty {
                continue;
            }
            return Ok(vec![]);
        }
        let list: Vec<&Value> = match &value {
            Value::Array(a) => a.iter().collect(),
            v => vec![v],
        };
        let wanted: Vec<Uuid> = list.iter().filter_map(|v| v.as_str()).filter_map(|s| Uuid::parse_str(s).ok()).collect();
        let found: HashSet<Uuid> = if wanted.is_empty() {
            HashSet::new()
        } else {
            tx.query("select id from product where id = any($1) and status = 'active'", &[&wanted])
                .await?
                .iter()
                .map(|r| r.get(0))
                .collect()
        };
        let resolved: Vec<String> = list
            .iter()
            .filter_map(|v| v.as_str())
            .filter(|s| Uuid::parse_str(s).is_ok_and(|u| found.contains(&u)))
            .map(|s| s.to_string())
            .collect();
        let is_list = value.is_array();
        if resolved.is_empty() {
            continue;
        }
        let mut seen = HashSet::new();
        let ids: Vec<String> = if is_list { resolved } else { resolved.into_iter().take(1).collect() };
        return Ok(ids.into_iter().filter(|i| seen.insert(i.clone())).collect());
    }
    Ok(vec![])
}

async fn own_picks(tx: &Tx, product: Uuid, intent: &str) -> Result<Vec<String>, AnyErr> {
    let rows = tx
        .query(
            "select pr.recommended_id from product_recommendation pr \
             inner join product p on p.id = pr.recommended_id \
             where pr.product_id = $1 and pr.intent = $2 and p.status = 'active' \
             order by pr.position asc",
            &[&product, &intent],
        )
        .await?;
    Ok(rows.iter().map(|r| r.get::<_, Uuid>(0).to_string()).collect())
}

struct Cand {
    id: Uuid,
    kind: String,
    vendor: String,
    tags: Vec<String>,
    shared: i64,
}

fn rank_related(base_type: &str, base_vendor: &str, base_tags: &[String], cands: Vec<Cand>) -> Vec<Uuid> {
    let tags: HashSet<String> = base_tags.iter().map(|t| t.to_lowercase()).collect();
    let same = |a: &str, b: &str| i64::from(!a.is_empty() && a.to_lowercase() == b.to_lowercase());
    let mut scored: Vec<(Uuid, usize, i64, i64, i64)> = cands
        .iter()
        .enumerate()
        .map(|(i, c)| {
            (
                c.id,
                i,
                c.shared,
                same(base_type, &c.kind) + same(base_vendor, &c.vendor),
                c.tags.iter().filter(|t| tags.contains(&t.to_lowercase())).count() as i64,
            )
        })
        .filter(|s| s.2 > 0 || s.3 > 0 || s.4 > 0)
        .collect();
    scored.sort_by(|a, b| {
        i64::from(b.2 > 0)
            .cmp(&i64::from(a.2 > 0))
            .then(b.2.cmp(&a.2))
            .then(b.3.cmp(&a.3))
            .then(b.4.cmp(&a.4))
            .then(a.1.cmp(&b.1))
    });
    scored.into_iter().map(|s| s.0).collect()
}

const POOL: i64 = 120;

async fn related_product_ids(tx: &Tx, product: Uuid) -> Result<Vec<Uuid>, AnyErr> {
    let base = tx.query("select product_type, vendor, tags from product where id = $1", &[&product]).await?;
    let Some(base) = base.first() else { return Ok(vec![]) };
    let kind: String = base.get::<_, Option<String>>(0).unwrap_or_default();
    let vendor: String = base.get::<_, Option<String>>(1).unwrap_or_default();
    let tags: Vec<String> = base.get::<_, Option<Vec<String>>>(2).unwrap_or_default();
    let shared_rows = tx
        .query(
            "select product_id, count(*) from collection_product \
             where collection_id in (select collection_id from collection_product where product_id = $1) \
               and product_id <> $1 group by product_id",
            &[&product],
        )
        .await?;
    let shared: HashMap<Uuid, i64> = shared_rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    let shared_ids: Vec<Uuid> = shared.keys().copied().collect();
    let mut conds: Vec<String> = Vec::new();
    let mut n = 2;
    let kind_l = kind.to_lowercase();
    let vendor_l = vendor.to_lowercase();
    let mut ps: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = vec![&product];
    if !shared_ids.is_empty() {
        conds.push(format!("id = any(${n})"));
        ps.push(&shared_ids);
        n += 1;
    }
    if !kind.is_empty() {
        conds.push(format!("lower(product_type) = ${n}"));
        ps.push(&kind_l);
        n += 1;
    }
    if !vendor.is_empty() {
        conds.push(format!("lower(vendor) = ${n}"));
        ps.push(&vendor_l);
        n += 1;
    }
    if !tags.is_empty() {
        conds.push(format!("tags && ${n}::text[]"));
        ps.push(&tags);
    }
    let cands = if conds.is_empty() {
        vec![]
    } else {
        let sql = format!(
            "select id, product_type, vendor, tags from product \
             where status = 'active' and id <> $1 and ({}) order by created_at desc limit {POOL}",
            conds.join(" or ")
        );
        tx.query(&sql, &ps)
            .await?
            .iter()
            .map(|r| Cand {
                id: r.get(0),
                kind: r.get::<_, Option<String>>(1).unwrap_or_default(),
                vendor: r.get::<_, Option<String>>(2).unwrap_or_default(),
                tags: r.get::<_, Option<Vec<String>>>(3).unwrap_or_default(),
                shared: shared.get(&r.get::<_, Uuid>(0)).copied().unwrap_or(0),
            })
            .collect()
    };
    let ranked = rank_related(&kind, &vendor, &tags, cands);
    let mut exclude = vec![product];
    exclude.extend(ranked.iter().copied());
    let sellers = tx
        .query(
            "select p.id from product p where p.status = 'active' and not (p.id = any($1)) \
             order by (select coalesce(sum(ol.quantity), 0) from order_line ol \
               join variant v on v.id = ol.variant_id join \"order\" o on o.id = ol.order_id \
               where v.product_id = p.id and o.status not in ('draft', 'cancelled') and not o.is_test) desc, \
             p.created_at desc, p.id desc limit $2",
            &[&exclude, &POOL],
        )
        .await?;
    let mut out = ranked;
    out.extend(sellers.iter().map(|r| r.get::<_, Uuid>(0)));
    Ok(out)
}

/// firstAvailable: in-stock products of a ranked list, loaded `wanted * 3` at a time.
async fn first_available(tx: &Tx, ids: &[String], wanted: usize) -> Result<Vec<Loaded>, AnyErr> {
    let chunk = (wanted * 3).max(1);
    let mut found = Vec::new();
    let none = HashMap::new();
    let mut at = 0;
    while at < ids.len() && found.len() < wanted {
        let slice: Vec<Uuid> = ids[at..(at + chunk).min(ids.len())].iter().filter_map(|s| Uuid::parse_str(s).ok()).collect();
        let loaded = load_products(tx, &slice, &none).await?;
        found.extend(loaded.into_iter().filter(|l| l.variants.iter().any(|v| v.available)));
        at += chunk;
    }
    found.truncate(wanted);
    Ok(found)
}

/// recommendedProducts: None when the product id names no product.
pub async fn recommended(tx: &Tx, p: &Params) -> Result<Option<Vec<Loaded>>, AnyErr> {
    let Some((raw, id)) = resolve_product(tx, &p.product_id).await? else { return Ok(None) };
    let wanted = p.limit.clamp(1, 10) as usize;
    let mut picks: HashMap<&str, Vec<String>> = HashMap::new();
    for (intent, key) in [("related", "related_products"), ("complementary", "complementary_products")] {
        let own = own_picks(tx, id, intent).await?;
        let list = if !own.is_empty() { own } else { metafield_picks(tx, id, key).await? };
        picks.insert(intent, list.into_iter().filter(|x| *x != raw).collect());
    }
    if p.complementary {
        let got = first_available(tx, &picks["complementary"], wanted).await?;
        if !got.is_empty() {
            return Ok(Some(got));
        }
    }
    let mut seen = HashSet::new();
    let mut ids: Vec<String> = Vec::new();
    for x in picks["related"].iter().cloned().chain(related_product_ids(tx, id).await?.iter().map(|u| u.to_string())) {
        if seen.insert(x.clone()) {
            ids.push(x);
        }
    }
    Ok(Some(first_available(tx, &ids, wanted).await?))
}
