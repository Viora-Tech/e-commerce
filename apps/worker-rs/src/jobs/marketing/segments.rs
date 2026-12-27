//! Who a campaign goes to: `campaignAudience` (packages/core/src/marketing/audience.ts) with
//! `evaluateSegment` / `needsSegmentExtras` (customers/segments.ts), `segmentExtras`
//! (customers/segment-extras.ts), `customerSpentSql` (customers/spent.ts) and `normalisePhone`.

use crate::db::Cached;
use chrono::{DateTime, Utc};
use deadpool_postgres::Transaction;
use serde_json::Value as Json;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const DAY_MS: f64 = 86_400_000.0;
const ABANDONED_CART_DAYS: i64 = 30;

/// core `ORDER_NET_PAID` (customers/spent.ts), for an `"order" o` row.
const ORDER_NET_PAID: &str = r#"greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))"#;

/// `normalisePhone`: digits only; 10 digits get 91 in front, 0 + 10 digits too; 11 to 15 digits as
/// they are; anything else is no number.
pub fn normalise_phone(raw: Option<&str>) -> Option<String> {
    let digits: String = raw.unwrap_or("").chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() == 10 {
        return Some(format!("91{digits}"));
    }
    if digits.len() == 11 && digits.starts_with('0') {
        return Some(format!("91{}", &digits[1..]));
    }
    (digits.len() >= 11 && digits.len() <= 15).then_some(digits)
}

/// `decryptCustomerPhone(value, secret)`: a plain number as it is, an encrypted one opened with the
/// keyring, null when it does not open.
pub fn decrypt_phone(value: Option<&str>, keyring: &[String]) -> Option<String> {
    let v = value?;
    if v.is_empty() {
        return Some(String::new());
    }
    if !crate::secrets::is_encrypted(v) {
        return Some(v.to_string());
    }
    crate::secrets::decrypt(v, keyring).ok()
}

/// JS `Number.parseFloat`: the longest number at the start (after white space), NaN when none.
pub fn parse_float(s: &str) -> f64 {
    let t = s.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    if t[i..].starts_with("Infinity") {
        return if b.first() == Some(&b'-') { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    let start_digits = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - start_digits;
    if i < b.len() && b[i] == b'.' {
        let dot = i;
        i += 1;
        let frac = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        digits += i - frac;
        if digits == 0 {
            i = dot;
        }
    }
    if digits == 0 {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let ed = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > ed {
            i = j;
        }
    }
    let num = &t[..i];
    let num = num.strip_suffix('.').unwrap_or(num);
    num.parse::<f64>().unwrap_or(f64::NAN)
}

/// One customer's facts for the segment rules (`SegmentCustomer`). The extra facts are `None`
/// when the rules needed none (TS: `undefined`).
#[derive(Default, Clone)]
pub struct Facts {
    pub spent: f64,
    pub order_count: f64,
    pub state_code: Option<String>,
    pub tags: Vec<String>,
    pub last_order_at: Option<i64>,
    pub accepts_marketing: bool,
    pub has_gstin: bool,
    pub extras: Option<Extras>,
}

#[derive(Default, Clone)]
pub struct Extras {
    pub city: Option<String>,
    pub created_at: Option<i64>,
    pub first_order_at: Option<i64>,
    pub product_ids: Vec<String>,
    pub cod_orders: f64,
    pub rto_orders: f64,
    pub abandoned_cart: bool,
}

const EXTRA_FIELDS: [&str; 7] = ["city", "customer_days", "first_order_days", "product", "cod_orders", "rto_orders", "abandoned_cart"];

/// `rules.conditions ?? []`; anything else that is not a list throws in TS (the store is skipped).
fn conditions(rules: &Json) -> anyhow::Result<Vec<Json>> {
    match rules.get("conditions") {
        None | Some(Json::Null) => Ok(vec![]),
        Some(Json::Array(a)) => Ok(a.clone()),
        Some(_) => anyhow::bail!("segment rules: conditions is not a list"),
    }
}

/// `needsSegmentExtras(rules)`.
pub fn needs_extras(rules: &Json) -> anyhow::Result<bool> {
    Ok(conditions(rules)?.iter().any(|c| c.get("field").and_then(Json::as_str).is_some_and(|f| EXTRA_FIELDS.contains(&f))))
}

fn to_number(v: &str) -> f64 {
    let n = parse_float(v);
    if n.is_finite() { n } else { 0.0 }
}

fn bounds(v: &str) -> (f64, f64) {
    let mut parts = v.split(',');
    let lo = parts.next().map(parse_float).unwrap_or(f64::NAN);
    let hi = parts.next().map(parse_float).unwrap_or(f64::NAN);
    (if lo.is_finite() { lo } else { f64::NEG_INFINITY }, if hi.is_finite() { hi } else { f64::INFINITY })
}

fn compare_number(actual: f64, op: &str, expected: f64) -> bool {
    match op {
        "gte" => actual >= expected,
        "lte" => actual <= expected,
        "eq" => actual == expected,
        "neq" => actual != expected,
        _ => false,
    }
}

fn compare_range(actual: f64, op: &str, v: &str) -> bool {
    if op != "between" {
        return compare_number(actual, op, to_number(v));
    }
    let (lo, hi) = bounds(v);
    actual >= lo && actual <= hi
}

fn js_lower_trim(s: &str) -> String {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_lowercase()
}

fn compare_text(actual: Option<&str>, op: &str, expected: &str) -> bool {
    let a = js_lower_trim(actual.unwrap_or(""));
    let b = js_lower_trim(expected);
    match op {
        "eq" => a == b,
        "neq" => a != b,
        "contains" => a.contains(&b),
        _ => false,
    }
}

fn compare_tags(tags: &[String], op: &str, expected: &str) -> bool {
    let wanted = js_lower_trim(expected);
    if wanted.is_empty() {
        return op == "neq";
    }
    let has = tags.iter().any(|t| js_lower_trim(t) == wanted);
    if op == "neq" { !has } else { has }
}

fn compare_flag(actual: bool, op: &str, v: &str) -> bool {
    let wants = v == "true";
    if op == "eq" { actual == wants } else { actual != wants }
}

fn days_since(when: Option<i64>, now: i64) -> Option<f64> {
    when.map(|t| (now - t) as f64 / DAY_MS)
}

/// `matchesCondition(customer, condition, now)`.
fn matches(c: &Facts, cond: &Json, now: i64) -> anyhow::Result<bool> {
    let field = cond.get("field").and_then(Json::as_str).unwrap_or("");
    let op = cond.get("op").and_then(Json::as_str).unwrap_or("");
    let Some(value) = cond.get("value").and_then(Json::as_str) else { anyhow::bail!("segment rules: a condition without a text value") };
    let x = c.extras.as_ref();
    Ok(match field {
        "spend" => compare_range(c.spent, op, value),
        "orders" => compare_range(c.order_count, op, value),
        "state" => compare_text(c.state_code.as_deref(), op, value),
        "tag" => compare_tags(&c.tags, op, value),
        "marketing" => compare_flag(c.accepts_marketing, op, value),
        "business" => compare_flag(c.has_gstin, op, value),
        "aov" => c.order_count > 0.0 && compare_range((c.spent / c.order_count).round(), op, value),
        "city" => x.is_some_and(|x| compare_text(x.city.as_deref(), op, value)),
        "product" => x.is_some_and(|x| {
            let has = x.product_ids.iter().any(|p| p == value.trim());
            if op == "neq" { !has } else { has }
        }),
        "cod_orders" => x.is_some_and(|x| compare_range(x.cod_orders, op, value)),
        "rto_orders" => x.is_some_and(|x| compare_range(x.rto_orders, op, value)),
        "abandoned_cart" => x.is_some_and(|x| compare_flag(x.abandoned_cart, op, value)),
        _ => {
            let when = match field {
                "customer_days" => x.and_then(|x| x.created_at),
                "first_order_days" => x.and_then(|x| x.first_order_at),
                _ => c.last_order_at,
            };
            match days_since(when, now) {
                None => false,
                Some(d) => compare_range(d, op, value),
            }
        }
    })
}

/// `evaluateSegment(customer, rules, now)`.
pub fn evaluate(c: &Facts, rules: &Json, now: i64) -> anyhow::Result<bool> {
    let conds = conditions(rules)?;
    if conds.is_empty() {
        return Ok(true);
    }
    let any = rules.get("match").and_then(Json::as_str) == Some("any");
    for cond in &conds {
        let m = matches(c, cond, now)?;
        if any && m {
            return Ok(true);
        }
        if !any && !m {
            return Ok(false);
        }
    }
    Ok(!any)
}

fn ms(t: Option<DateTime<Utc>>) -> Option<i64> {
    t.map(|t| t.timestamp_millis())
}

/// `segmentExtras(tx, ids, now)`: city, signup, first order, products bought, COD and RTO counts,
/// an abandoned cart in the last 30 days.
pub async fn extras(tx: &Transaction<'_>, ids: &[Uuid], now: i64) -> anyhow::Result<HashMap<Uuid, Extras>> {
    let mut out = HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    let ids = ids.to_vec();
    let counted = "o.customer_id = any($1) and o.status <> 'cancelled' and o.is_test = false and o.status <> 'draft'";
    let people = tx.q("select id, created_at, default_address ->> 'city' from customer where id = any($1)", &[&ids]).await?;
    let orders = tx
        // rust-api-ok: the fixed `counted` filter, ids are a parameter
        .q(&format!("select o.customer_id, min(o.placed_at), (count(*) filter (where o.payment_method = 'cod'))::int from \"order\" o where {counted} group by o.customer_id"), &[&ids])
        .await?;
    let bought = tx
        // rust-api-ok: the fixed `counted` filter, ids are a parameter
        .q(&format!("select distinct o.customer_id, v.product_id from order_line ol join \"order\" o on o.id = ol.order_id join variant v on v.id = ol.variant_id where {counted}"), &[&ids])
        .await?;
    let rtos = tx
        .q("select o.customer_id, count(*)::int from return_request r join \"order\" o on o.id = r.order_id where o.customer_id = any($1) and r.kind = 'rto' group by o.customer_id", &[&ids])
        .await?;
    let since = super::super::member_alerts::at(now - ABANDONED_CART_DAYS * 86_400_000);
    let carts = tx.q("select distinct customer_id from cart where customer_id = any($1) and status = 'abandoned' and updated_at > $2", &[&ids, &since]).await?;
    for p in &people {
        out.insert(
            p.get::<_, Uuid>(0),
            Extras { city: p.get(2), created_at: ms(p.get(1)), ..Default::default() },
        );
    }
    for o in &orders {
        let Some(id) = o.get::<_, Option<Uuid>>(0) else { continue };
        if let Some(e) = out.get_mut(&id) {
            e.first_order_at = ms(o.get(1));
            e.cod_orders = o.get::<_, i32>(2) as f64;
        }
    }
    for b in &bought {
        let (Some(id), Some(product)) = (b.get::<_, Option<Uuid>>(0), b.get::<_, Option<Uuid>>(1)) else { continue };
        if let Some(e) = out.get_mut(&id) {
            e.product_ids.push(product.to_string());
        }
    }
    for r in &rtos {
        let Some(id) = r.get::<_, Option<Uuid>>(0) else { continue };
        if let Some(e) = out.get_mut(&id) {
            e.rto_orders = r.get::<_, i32>(1) as f64;
        }
    }
    for c in &carts {
        let Some(id) = c.get::<_, Option<Uuid>>(0) else { continue };
        if let Some(e) = out.get_mut(&id) {
            e.abandoned_cart = true;
        }
    }
    Ok(out)
}

/// One person a campaign goes to: (customer, address).
pub struct Member {
    pub customer: Uuid,
    pub to: String,
}

/// `campaignAudience(tx, { kind, segmentId, now }, secret)`: consenting, subscribed customers who
/// match the segment, one per address (email lower-cased, phone normalised), in the database's order.
pub async fn audience(tx: &Transaction<'_>, kind: &str, segment: Option<Uuid>, now: i64, keyring: &[String]) -> anyhow::Result<Vec<Member>> {
    let mut rules: Option<Json> = None;
    if let Some(seg) = segment {
        let Some(row) = tx.q_opt("select rules from customer_segment where id = $1", &[&seg]).await? else { return Ok(vec![]) };
        rules = Some(row.get::<_, Option<Json>>(0).unwrap_or(Json::Null));
    }
    let consent = if kind == "email" {
        "customer.accepts_marketing = true and customer.email is not null"
    } else {
        "customer.accepts_whatsapp = true and customer.phone is not null"
    };
    let sql = format!(
        // rust-api-ok: fixed fragments only (ORDER_NET_PAID, the consent filter for the kind)
        "select customer.id, customer.email, customer.phone, customer.tags, customer.accepts_marketing, customer.default_address ->> 'stateCode', \
           coalesce(btrim(customer.gstin), '') <> '', \
           (select count(*)::int from \"order\" o where o.customer_id = customer.id and o.status not in ('draft', 'cancelled') and not o.is_test), \
           (select coalesce(sum({ORDER_NET_PAID}), 0)::int from \"order\" o where o.customer_id = customer.id and o.status <> 'draft' and not o.is_test), \
           (select max(o.placed_at) from \"order\" o where o.customer_id = customer.id and o.status not in ('draft', 'cancelled') and not o.is_test) \
         from customer where ({consent}) and customer.unsubscribed_at is null"
    );
    let rows = tx.q(&sql, &[]).await?;
    let extra = match &rules {
        Some(r) if needs_extras(r)? => {
            let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
            Some(extras(tx, &ids, now).await?)
        }
        _ => None,
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for r in &rows {
        let id: Uuid = r.get(0);
        if let Some(rules) = &rules {
            let facts = Facts {
                spent: r.get::<_, Option<i32>>(8).unwrap_or(0) as f64,
                order_count: r.get::<_, Option<i32>>(7).unwrap_or(0) as f64,
                state_code: r.get(5),
                tags: r.get::<_, Option<Vec<String>>>(3).unwrap_or_default(),
                last_order_at: ms(r.get(9)),
                accepts_marketing: r.get(4),
                has_gstin: r.get::<_, Option<bool>>(6).unwrap_or(false),
                extras: extra.as_ref().and_then(|m| m.get(&id).cloned()),
            };
            if !evaluate(&facts, rules, now)? {
                continue;
            }
        }
        let to = if kind == "email" {
            r.get::<_, Option<String>>(1).map(|e| js_lower_trim(&e))
        } else {
            normalise_phone(decrypt_phone(r.get::<_, Option<String>>(2).as_deref(), keyring).as_deref())
        };
        let Some(to) = to.filter(|t| !t.is_empty()) else { continue };
        if !seen.insert(to.clone()) {
            continue;
        }
        out.push(Member { customer: id, to });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn js_parse_float() {
        assert_eq!(parse_float("12.5abc"), 12.5);
        assert_eq!(parse_float("  7"), 7.0);
        assert_eq!(parse_float("1e3"), 1000.0);
        assert_eq!(parse_float("1e"), 1.0);
        assert_eq!(parse_float(".5"), 0.5);
        assert_eq!(parse_float("5."), 5.0);
        assert!(parse_float("").is_nan());
        assert!(parse_float("abc").is_nan());
        assert!(parse_float(".").is_nan());
        assert_eq!(parse_float("-Infinity"), f64::NEG_INFINITY);
        assert_eq!(parse_float("-3,4"), -3.0);
    }

    #[test]
    fn phones() {
        assert_eq!(normalise_phone(Some("98765 43210")).as_deref(), Some("919876543210"));
        assert_eq!(normalise_phone(Some("09876543210")).as_deref(), Some("919876543210"));
        assert_eq!(normalise_phone(Some("+44 20 7946 0958")).as_deref(), Some("442079460958"));
        assert_eq!(normalise_phone(Some("12345")), None);
        assert_eq!(normalise_phone(None), None);
    }

    #[test]
    fn rules() {
        let c = Facts { spent: 50_000.0, order_count: 2.0, tags: vec![" VIP ".into()], ..Default::default() };
        let now = 0;
        assert!(evaluate(&c, &json!({ "match": "all", "conditions": [] }), now).unwrap());
        assert!(evaluate(&c, &json!({ "match": "all", "conditions": [{ "field": "spend", "op": "between", "value": "40000," }] }), now).unwrap());
        assert!(!evaluate(&c, &json!({ "match": "all", "conditions": [{ "field": "tag", "op": "neq", "value": "vip" }] }), now).unwrap());
        assert!(evaluate(&c, &json!({ "match": "any", "conditions": [{ "field": "orders", "op": "eq", "value": "9" }, { "field": "aov", "op": "gte", "value": "25000" }] }), now).unwrap());
        // No extras loaded: the newer fields never match.
        assert!(!evaluate(&c, &json!({ "match": "all", "conditions": [{ "field": "city", "op": "neq", "value": "x" }] }), now).unwrap());
        // No last order: day rules fail.
        assert!(!evaluate(&c, &json!({ "conditions": [{ "field": "last_order_days", "op": "gte", "value": "1" }] }), now).unwrap());
        assert!(evaluate(&c, &json!({ "conditions": "x" }), now).is_err());
    }
}
