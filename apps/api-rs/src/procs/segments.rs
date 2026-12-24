//! `customers.segments` (`listSegments`, services/customer-segment.service.ts): every saved segment
//! with how many customers match it now (core customers/segments.ts `evaluateSegment`, facts from
//! `listAllCustomers` and, when a rule needs them, `segmentExtras`).
use super::dashboard::js_trim;
use super::{cell, query_c, Out, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use std::collections::HashMap;

const DAY_MS: f64 = 86_400_000.0;
const MAX_SEGMENTS: usize = 5000;
const MAX_CUSTOMERS: usize = 50_000;
const EXTRA_FIELDS: &[&str] = &["city", "customer_days", "first_order_days", "product", "cod_orders", "rto_orders", "abandoned_cart"];

const SEGMENTS: &str = r#"select "id", "store_id", "name", "rules", "created_at", "updated_at" from "customer_segment" order by "customer_segment"."name" asc limit 5001"#;

/// `listAllCustomers(tx, {})`'s columns the rules read: state, tags, marketing, GSTIN, orders,
/// spent, last order (same subqueries as the customer list).
const CUSTOMERS: &str = r#"select "id", ("default_address" ->> 'stateCode'), "tags", "accepts_marketing", (coalesce(btrim("gstin"), '') <> ''), (
  select count(*)::int from "order" o
  where o.customer_id = c.id and o.status <> 'draft' and not o.is_test), (select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::int from "order" o
    where o.customer_id = c.id and o.status <> 'draft' and not o.is_test), (
  select max(o.placed_at) from "order" o
  where o.customer_id = c.id and o.status <> 'draft' and not o.is_test) from "customer" "c" where "c"."merged_into_id" is null order by "c"."created_at" desc limit 50001"#;

// segmentExtras(tx, null, now)
const X_PEOPLE: &str = r#"select "id", "created_at", ("default_address" ->> 'city') from "customer" limit 100001"#;
const X_ORDERS: &str = r#"select "customer_id", min("placed_at"), count(*) filter (where "payment_method" = 'cod')::int from "order" where ("order"."customer_id" is not null and "order"."status" <> 'cancelled' and "order"."is_test" = false and "order"."status" <> 'draft') group by "order"."customer_id""#;
const X_BOUGHT: &str = r#"select distinct "order"."customer_id", "variant"."product_id" from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" where ("order"."customer_id" is not null and "order"."status" <> 'cancelled' and "order"."is_test" = false and "order"."status" <> 'draft') limit 1000001"#;
const X_RTOS: &str = r#"select "order"."customer_id", count(*)::int from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("order"."customer_id" is not null and "return_request"."kind" = 'rto') group by "order"."customer_id""#;
const X_CARTS: &str = r#"select distinct "customer_id" from "cart" where ("cart"."customer_id" is not null and "cart"."status" = 'abandoned' and "cart"."updated_at" > $1)"#;

struct Customer {
    state: Option<String>,
    tags: Vec<String>,
    marketing: bool,
    gstin: bool,
    orders: i64,
    spent: i64,
    last: Option<DateTime<Utc>>,
    x: Option<Extra>,
}

#[derive(Clone, Default)]
struct Extra {
    city: Option<String>,
    created: Option<DateTime<Utc>>,
    first: Option<DateTime<Utc>>,
    products: Vec<String>,
    cod: i64,
    rto: i64,
    abandoned: bool,
}

struct Cond {
    field: String,
    op: String,
    value: String,
}

/// JS `Number.parseFloat`: the longest number at the start, after leading white space.
pub(super) fn js_parse_float(s: &str) -> f64 {
    let t = js_trim(s);
    let re = regex::Regex::new(r"^[+-]?(Infinity|([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?)").expect("re");
    let Some(m) = re.find(t) else { return f64::NAN };
    let m = m.as_str();
    if m.ends_with("Infinity") {
        return if m.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    m.parse::<f64>().unwrap_or(f64::NAN)
}

fn to_number(v: &str) -> f64 {
    let n = js_parse_float(v);
    if n.is_finite() { n } else { 0.0 }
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

fn compare_range(actual: f64, op: &str, value: &str) -> bool {
    if op != "between" {
        return compare_number(actual, op, to_number(value));
    }
    let mut parts = value.split(',');
    let lo = parts.next().map(js_parse_float).unwrap_or(f64::NAN);
    let hi = parts.next().map(js_parse_float).unwrap_or(f64::NAN);
    let lo = if lo.is_finite() { lo } else { f64::NEG_INFINITY };
    let hi = if hi.is_finite() { hi } else { f64::INFINITY };
    actual >= lo && actual <= hi
}

fn lower(s: &str) -> String {
    js_trim(s).to_lowercase()
}

fn compare_text(actual: Option<&str>, op: &str, expected: &str) -> bool {
    let (a, b) = (lower(actual.unwrap_or("")), lower(expected));
    match op {
        "eq" => a == b,
        "neq" => a != b,
        "contains" => a.contains(&b),
        _ => false,
    }
}

fn compare_flag(actual: bool, op: &str, value: &str) -> bool {
    let wants = value == "true";
    if op == "eq" { actual == wants } else { actual != wants }
}

fn days_since(when: Option<DateTime<Utc>>, now_ms: i64) -> Option<f64> {
    when.map(|w| (now_ms - w.timestamp_millis()) as f64 / DAY_MS)
}

fn matches(c: &Customer, k: &Cond, now_ms: i64) -> bool {
    let (op, value) = (k.op.as_str(), k.value.as_str());
    match k.field.as_str() {
        "spend" => compare_range(c.spent as f64, op, value),
        "orders" => compare_range(c.orders as f64, op, value),
        "state" => compare_text(c.state.as_deref(), op, value),
        "tag" => {
            let wanted = lower(value);
            if wanted.is_empty() {
                return op == "neq";
            }
            let has = c.tags.iter().any(|t| lower(t) == wanted);
            if op == "neq" { !has } else { has }
        }
        "marketing" => compare_flag(c.marketing, op, value),
        "business" => compare_flag(c.gstin, op, value),
        "aov" => c.orders > 0 && compare_range((c.spent as f64 / c.orders as f64 + 0.5).floor(), op, value),
        "city" => c.x.as_ref().is_some_and(|x| compare_text(x.city.as_deref(), op, value)),
        "product" => c.x.as_ref().is_some_and(|x| {
            let has = x.products.iter().any(|p| p == js_trim(value));
            if op == "neq" { !has } else { has }
        }),
        "cod_orders" => c.x.as_ref().is_some_and(|x| compare_range(x.cod as f64, op, value)),
        "rto_orders" => c.x.as_ref().is_some_and(|x| compare_range(x.rto as f64, op, value)),
        "abandoned_cart" => c.x.as_ref().is_some_and(|x| compare_flag(x.abandoned, op, value)),
        f => {
            let when = match f {
                "customer_days" => c.x.as_ref().and_then(|x| x.created),
                "first_order_days" => c.x.as_ref().and_then(|x| x.first),
                _ => c.last,
            };
            days_since(when, now_ms).is_some_and(|d| compare_range(d, op, value))
        }
    }
}

/// A segment's rules as `evaluateSegment` reads them; None for JSON TS might read differently.
fn rules_of(v: &Value) -> Option<(bool, Vec<Cond>)> {
    let o = v.as_object()?;
    let any = match o.get("match") {
        Some(Value::String(m)) => m == "any",
        None | Some(Value::Null) => false,
        Some(_) => false,
    };
    let conds = match o.get("conditions") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a
            .iter()
            .map(|c| {
                let c = c.as_object()?;
                let s = |k: &str| c.get(k).and_then(Value::as_str).map(str::to_string);
                let (field, op) = (s("field")?, s("op")?);
                let value = match c.get("value")? {
                    Value::String(v) => v.clone(),
                    // A number (saved by hand): `parseFloat` reads it the same as its text, but
                    // only where TS compares it as a number; elsewhere TS would throw.
                    Value::Number(n) => {
                        let as_text = matches!(field.as_str(), "state" | "tag" | "city" | "product");
                        let flag = matches!(field.as_str(), "marketing" | "business" | "abandoned_cart");
                        if as_text || (!flag && op == "between") {
                            return None;
                        }
                        let x = n.as_f64()?;
                        if !x.is_finite() || x.fract() != 0.0 || x.abs() > 1e15 {
                            return None;
                        }
                        format!("{}", x as i64)
                    }
                    _ => return None,
                };
                Some(Cond { field, op, value })
            })
            .collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    Some((any, conds))
}

async fn extras(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<HashMap<uuid::Uuid, Extra>> {
    let mut out: HashMap<uuid::Uuid, Extra> = HashMap::new();
    let people = query_c(ctx, X_PEOPLE, &[]).await?;
    if people.len() > 100_000 {
        return Err(Out::Fallback("more than 100000 customers with merged ones".into()));
    }
    for r in people {
        out.insert(r.get(0), Extra { created: Some(r.get(1)), city: r.get(2), ..Default::default() });
    }
    for r in query_c(ctx, X_ORDERS, &[]).await? {
        if let Some(e) = out.get_mut(&r.get::<_, uuid::Uuid>(0)) {
            e.first = r.get(1);
            e.cod = r.get::<_, i32>(2) as i64;
        }
    }
    let bought = query_c(ctx, X_BOUGHT, &[]).await?;
    if bought.len() > 1_000_000 {
        return Err(Out::Fallback("more than 1000000 customer-product pairs".into()));
    }
    for r in bought {
        let p: Option<uuid::Uuid> = r.get(1);
        if let (Some(e), Some(p)) = (out.get_mut(&r.get::<_, uuid::Uuid>(0)), p) {
            e.products.push(p.to_string());
        }
    }
    for r in query_c(ctx, X_RTOS, &[]).await? {
        if let Some(e) = out.get_mut(&r.get::<_, uuid::Uuid>(0)) {
            e.rto = r.get::<_, i32>(1) as i64;
        }
    }
    let since = now - Duration::days(30);
    for r in query_c(ctx, X_CARTS, &[&since]).await? {
        if let Some(e) = out.get_mut(&r.get::<_, uuid::Uuid>(0)) {
            e.abandoned = true;
        }
    }
    Ok(out)
}

/// `customers.segments`.
pub async fn segments(ctx: &Ctx<'_>) -> R<V> {
    let now = Utc::now();
    let segs = query_c(ctx, SEGMENTS, &[]).await?;
    if segs.len() > MAX_SEGMENTS {
        return Err(Out::Fallback("more than 5000 segments".into()));
    }
    if segs.is_empty() {
        return Ok(V::A(vec![]));
    }
    let mut rules = vec![];
    for s in &segs {
        let raw: Value = s.get(3);
        rules.push(rules_of(&raw).ok_or_else(|| Out::Fallback("segment rules JSON Rust does not read".into()))?);
    }
    let rows = query_c(ctx, CUSTOMERS, &[]).await?;
    if rows.len() > MAX_CUSTOMERS {
        return Err(Out::Fallback("more than 50000 customers".into()));
    }
    let need_extras = rules.iter().any(|(_, cs)| cs.iter().any(|c| EXTRA_FIELDS.contains(&c.field.as_str())));
    let x = if need_extras { Some(extras(ctx, now).await?) } else { None };
    let mut customers = Vec::with_capacity(rows.len());
    for r in &rows {
        let id: uuid::Uuid = r.get(0);
        let tags: Vec<Option<String>> = r.get(2);
        let tags = tags.into_iter().collect::<Option<Vec<String>>>().ok_or_else(|| Out::Fallback("null tag".into()))?;
        customers.push(Customer {
            state: r.get(1),
            tags,
            marketing: r.get(3),
            gstin: r.get(4),
            orders: r.get::<_, i32>(5) as i64,
            spent: r.get::<_, i32>(6) as i64,
            last: r.get(7),
            x: x.as_ref().and_then(|m| m.get(&id).cloned()),
        });
    }
    let now_ms = now.timestamp_millis();
    let mut out = vec![];
    for (s, (any, conds)) in segs.iter().zip(&rules) {
        let count = customers
            .iter()
            .filter(|c| {
                if conds.is_empty() {
                    true
                } else if *any {
                    conds.iter().any(|k| matches(c, k, now_ms))
                } else {
                    conds.iter().all(|k| matches(c, k, now_ms))
                }
            })
            .count();
        const K: [&str; 6] = ["id", "storeId", "name", "rules", "createdAt", "updatedAt"];
        let mut f: Vec<(String, V)> = K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(s, n))).collect();
        f.push(("customerCount".into(), V::I(count as i64)));
        out.push(V::O(f));
    }
    Ok(V::A(out))
}

#[cfg(test)]
mod tests {
    use super::js_parse_float;

    #[test]
    fn parse_float_like_js() {
        assert_eq!(js_parse_float(" 12abc"), 12.0);
        assert_eq!(js_parse_float("1e3"), 1000.0);
        assert_eq!(js_parse_float("-.5x"), -0.5);
        assert_eq!(js_parse_float("Infinity"), f64::INFINITY);
        assert!(js_parse_float("abc").is_nan());
        assert!(js_parse_float("").is_nan());
        assert_eq!(js_parse_float("5."), 5.0);
        assert_eq!(js_parse_float("1e"), 1.0);
    }
}
