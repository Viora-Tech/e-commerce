//! Customer segments for discount eligibility, as packages/core/src does it: the pure rule check
//! (`evaluateSegment` / `matchesCondition`, customers/segments.ts), the facts it reads (the
//! customer row with `customerSpentSql`, customers/spent.ts) and the newer facts loaded only when
//! a rule needs one (`segmentExtras`, customers/segment-extras.ts).
//!
//! Numbers follow JavaScript (`parseFloat`, `Math.round`, times in whole milliseconds). A rule in
//! a shape TypeScript would throw on (a condition that is not an object of strings, conditions
//! that are not a list, tags missing where a rule reads them) is an `Err`: the caller hands back.
use super::db::WTx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value;
use uuid::Uuid;

const DAY_MS: f64 = 86_400_000.0;
/// "Abandoned a cart" looks back this far.
const ABANDONED_CART_DAYS: i64 = 30;

/// `SegmentCustomer`: the facts a rule can read.
#[derive(Clone, Debug, Default)]
pub struct Facts {
    pub spent: f64,
    pub order_count: f64,
    pub state_code: Option<String>,
    pub tags: Vec<String>,
    pub last_order_at: Option<DateTime<Utc>>,
    pub accepts_marketing: bool,
    pub has_gstin: bool,
    /// `segmentExtras`, loaded only when a rule reads one (None: every extra fact is unknown).
    pub extras: Option<Extras>,
}

#[derive(Clone, Debug, Default)]
pub struct Extras {
    pub city: Option<String>,
    pub created_at: Option<DateTime<Utc>>,
    pub first_order_at: Option<DateTime<Utc>>,
    pub product_ids: Vec<String>,
    pub cod_orders: f64,
    pub rto_orders: f64,
    pub abandoned_cart: bool,
}

/// `EXTRA_SEGMENT_FIELDS`.
const EXTRA_FIELDS: [&str; 7] = ["city", "customer_days", "first_order_days", "product", "cod_orders", "rto_orders", "abandoned_cart"];

/// JavaScript's `trim()` whitespace.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// JavaScript's `Number.parseFloat` (NaN as None).
pub fn js_parse_float(v: &str) -> Option<f64> {
    let t = v.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    if t[i..].starts_with("Infinity") {
        return Some(if b.first() == Some(&b'-') { f64::NEG_INFINITY } else { f64::INFINITY });
    }
    let digits_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - digits_start;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        let dot = i;
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
            frac_digits += 1;
        }
        if int_digits == 0 && frac_digits == 0 {
            i = dot;
        }
    }
    if int_digits == 0 && frac_digits == 0 {
        return None;
    }
    let mantissa_end = i;
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_start {
            i = j;
        }
    }
    let end = if i > mantissa_end { i } else { mantissa_end };
    t[..end].parse::<f64>().ok()
}

fn to_number(value: &str) -> f64 {
    js_parse_float(value).filter(|n| n.is_finite()).unwrap_or(0.0)
}

/// "min,max" for `between`; a missing side is open-ended.
fn bounds(value: &str) -> (f64, f64) {
    let mut parts = value.split(',');
    let lo = parts.next().and_then(js_parse_float).filter(|n| n.is_finite()).unwrap_or(f64::NEG_INFINITY);
    let hi = parts.next().and_then(js_parse_float).filter(|n| n.is_finite()).unwrap_or(f64::INFINITY);
    (lo, hi)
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
    let (lo, hi) = bounds(value);
    actual >= lo && actual <= hi
}

fn compare_text(actual: Option<&str>, op: &str, expected: &str) -> bool {
    let a = js_trim(actual.unwrap_or("")).to_lowercase();
    let b = js_trim(expected).to_lowercase();
    match op {
        "eq" => a == b,
        "neq" => a != b,
        "contains" => a.contains(&b),
        _ => false,
    }
}

fn compare_tags(tags: &[String], op: &str, expected: &str) -> bool {
    let wanted = js_trim(expected).to_lowercase();
    if wanted.is_empty() {
        return op == "neq";
    }
    let has = tags.iter().any(|t| js_trim(t).to_lowercase() == wanted);
    if op == "neq" {
        !has
    } else {
        has
    }
}

fn compare_flag(actual: bool, op: &str, value: &str) -> bool {
    let wants = value == "true";
    if op == "eq" {
        actual == wants
    } else {
        actual != wants
    }
}

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 {
        r + 1.0
    } else {
        r
    }
}

/// Whole milliseconds, as a JavaScript `Date` holds a time.
fn ms(t: DateTime<Utc>) -> f64 {
    t.timestamp_millis() as f64
}

fn days_since(when: Option<DateTime<Utc>>, now: DateTime<Utc>) -> Option<f64> {
    when.map(|t| (ms(now) - ms(t)) / DAY_MS)
}

/// `matchesCondition`. Err: a condition TypeScript would throw on (or Rust is unsure of).
pub fn matches_condition(c: &Facts, condition: &Value, now: DateTime<Utc>) -> Result<bool, ()> {
    let o = condition.as_object().ok_or(())?;
    let field = o.get("field").and_then(Value::as_str).ok_or(())?;
    let op = o.get("op").and_then(Value::as_str).ok_or(())?;
    let value = o.get("value").and_then(Value::as_str).ok_or(())?;
    let x = c.extras.as_ref();
    Ok(match field {
        "spend" => compare_range(c.spent, op, value),
        "orders" => compare_range(c.order_count, op, value),
        "state" => compare_text(c.state_code.as_deref(), op, value),
        "tag" => compare_tags(&c.tags, op, value),
        "marketing" => compare_flag(c.accepts_marketing, op, value),
        "business" => compare_flag(c.has_gstin, op, value),
        "aov" => {
            if c.order_count <= 0.0 {
                false
            } else {
                compare_range(js_round(c.spent / c.order_count), op, value)
            }
        }
        "city" => x.is_some_and(|e| compare_text(e.city.as_deref(), op, value)),
        "product" => match x {
            None => false,
            Some(e) => {
                let has = e.product_ids.iter().any(|p| p == js_trim(value));
                if op == "neq" {
                    !has
                } else {
                    has
                }
            }
        },
        "cod_orders" => x.is_some_and(|e| compare_range(e.cod_orders, op, value)),
        "rto_orders" => x.is_some_and(|e| compare_range(e.rto_orders, op, value)),
        "abandoned_cart" => x.is_some_and(|e| compare_flag(e.abandoned_cart, op, value)),
        _ => {
            let when = match field {
                "customer_days" => x.and_then(|e| e.created_at),
                "first_order_days" => x.and_then(|e| e.first_order_at),
                _ => c.last_order_at,
            };
            match days_since(when, now) {
                None => false,
                Some(d) => compare_range(d, op, value),
            }
        }
    })
}

/// `rules.conditions ?? []`, or Err for anything else TypeScript would throw on.
fn conditions(rules: &Value) -> Result<&[Value], ()> {
    let o = rules.as_object().ok_or(())?;
    match o.get("conditions") {
        None | Some(Value::Null) => Ok(&[]),
        Some(Value::Array(a)) => Ok(a.as_slice()),
        Some(_) => Err(()),
    }
}

/// `evaluateSegment`: an empty rule set matches everyone.
pub fn evaluate_segment(c: &Facts, rules: &Value, now: DateTime<Utc>) -> Result<bool, ()> {
    let list = conditions(rules)?;
    if list.is_empty() {
        return Ok(true);
    }
    let any = rules.get("match").and_then(Value::as_str) == Some("any");
    // `some` / `every` stop at the first answer, as JavaScript does (a later bad condition is
    // never read there either).
    for cond in list {
        let m = matches_condition(c, cond, now)?;
        if any && m {
            return Ok(true);
        }
        if !any && !m {
            return Ok(false);
        }
    }
    Ok(!any)
}

/// `needsSegmentExtras`.
pub fn needs_extras(rules: &[Value]) -> bool {
    rules.iter().any(|r| {
        conditions(r).unwrap_or(&[]).iter().any(|c| c.get("field").and_then(Value::as_str).is_some_and(|f| EXTRA_FIELDS.contains(&f)))
    })
}

/// `ORDER_NET_PAID` (customers/spent.ts) for an `"order" o` row.
const ORDER_NET_PAID: &str = "greatest(0, \
  (case \
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise \
    when o.payment_status in ('partially_paid', 'authorized') then ( \
      select coalesce(sum(p.amount_paise), 0) from \"payment\" p \
      where p.order_id = o.id and p.status = 'captured') \
    else 0 end) \
  - coalesce(o.carried_over_paise, 0) \
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0) \
  - (select coalesce(sum(r.amount_paise), 0) from \"refund\" r \
     where r.order_id = o.id and r.status in ('processed', 'manual')))";

/// `shopperFor`'s customer row: (id, facts without extras), by email (already trimmed, lowered).
pub async fn customer_facts(tx: &WTx<'_>, address: &str) -> Result<Option<(Uuid, Facts)>, AnyErr> {
    let sql = format!(
        "select c.id, c.tags, c.accepts_marketing, c.default_address ->> 'stateCode', coalesce(btrim(c.gstin), '') <> '', \
           (select count(*)::int from \"order\" o where o.customer_id = c.id and o.status not in ('draft', 'cancelled') and not o.is_test), \
           (select coalesce(sum({ORDER_NET_PAID}), 0)::int from \"order\" o where o.customer_id = c.id and o.status <> 'draft' and not o.is_test), \
           (select max(o.placed_at) from \"order\" o where o.customer_id = c.id and o.status not in ('draft', 'cancelled') and not o.is_test) \
         from customer c where lower(c.email) = $1 limit 1"
    );
    let rows = tx.query(&sql, &[&address]).await?;
    let Some(r) = rows.first() else { return Ok(None) };
    Ok(Some((
        r.get(0),
        Facts {
            tags: r.get(1),
            accepts_marketing: r.get(2),
            state_code: r.get(3),
            has_gstin: r.get(4),
            order_count: r.get::<_, i32>(5) as f64,
            spent: r.get::<_, i32>(6) as f64,
            last_order_at: r.get(7),
            extras: None,
        },
    )))
}

/// `segmentExtras(tx, [id], now)` for one customer.
pub async fn extras(tx: &WTx<'_>, id: Uuid, now: DateTime<Utc>) -> Result<Extras, AnyErr> {
    let person = tx.query("select created_at, default_address ->> 'city' from customer where id = $1", &[&id]).await?;
    let mut e = Extras::default();
    if let Some(p) = person.first() {
        e.created_at = p.get(0);
        e.city = p.get(1);
    }
    let orders = tx
        .query(
            "select min(placed_at), count(*) filter (where payment_method = 'cod')::int from \"order\" \
             where customer_id = $1 and status <> 'cancelled' and is_test = false and status <> 'draft'",
            &[&id],
        )
        .await?;
    if let Some(o) = orders.first() {
        e.first_order_at = o.get(0);
        e.cod_orders = o.get::<_, i32>(1) as f64;
    }
    for b in tx
        .query(
            "select distinct v.product_id from order_line ol inner join \"order\" o on o.id = ol.order_id \
             inner join variant v on v.id = ol.variant_id \
             where o.customer_id = $1 and o.status <> 'cancelled' and o.is_test = false and o.status <> 'draft'",
            &[&id],
        )
        .await?
    {
        if let Some(p) = b.get::<_, Option<Uuid>>(0) {
            e.product_ids.push(p.to_string());
        }
    }
    let rtos = tx
        .query(
            "select count(*)::int from return_request rr inner join \"order\" o on o.id = rr.order_id \
             where o.customer_id = $1 and rr.kind = 'rto'",
            &[&id],
        )
        .await?;
    e.rto_orders = rtos.first().map_or(0, |r| r.get::<_, i32>(0)) as f64;
    // `new Date(now - 30 days)`: whole milliseconds, as JavaScript sends it.
    let since = DateTime::<Utc>::from_timestamp_millis(now.timestamp_millis() - ABANDONED_CART_DAYS * 86_400_000).ok_or("bad time")?;
    e.abandoned_cart = !tx
        .query("select 1 from cart where customer_id = $1 and status = 'abandoned' and updated_at > $2 limit 1", &[&id, &since])
        .await?
        .is_empty();
    Ok(e)
}

/// The ids of the segments (of `wanted`) this customer is in, as `shopperFor` works them out.
/// Err for a segment rule TypeScript would throw on, or an id that is not a uuid.
pub async fn customer_segments(tx: &WTx<'_>, id: Uuid, mut facts: Facts, wanted: &[String], now: DateTime<Utc>) -> Result<Vec<String>, AnyErr> {
    let ids: Vec<Uuid> = wanted.iter().map(|s| Uuid::parse_str(s)).collect::<Result<_, _>>().map_err(|_| "segment id is not a uuid")?;
    let segments: Vec<(Uuid, Value)> = tx
        .query("select id, rules from customer_segment where id = any($1)", &[&ids])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let rules: Vec<Value> = segments.iter().map(|(_, r)| r.clone()).collect();
    if needs_extras(&rules) {
        facts.extras = Some(extras(tx, id, now).await?);
    }
    let mut out = vec![];
    for (sid, r) in &segments {
        match evaluate_segment(&facts, r, now) {
            Ok(true) => out.push(sid.to_string()),
            Ok(false) => {}
            Err(()) => return Err(super::discounts::NOT_PORTED_SEGMENTS.into()),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_float_like_javascript() {
        assert_eq!(js_parse_float("12.5abc"), Some(12.5));
        assert_eq!(js_parse_float("  -3"), Some(-3.0));
        assert_eq!(js_parse_float(".5"), Some(0.5));
        assert_eq!(js_parse_float("5."), Some(5.0));
        assert_eq!(js_parse_float("1e3x"), Some(1000.0));
        assert_eq!(js_parse_float("1e"), Some(1.0));
        assert_eq!(js_parse_float("-Infinity"), Some(f64::NEG_INFINITY));
        assert_eq!(js_parse_float(""), None);
        assert_eq!(js_parse_float("."), None);
        assert_eq!(js_parse_float("abc"), None);
    }

    /// `evaluateSegment` over facts × rules, against TypeScript's answers
    /// (`tools/page_parity/gen_segments.ts`).
    #[test]
    fn segments_match_typescript() {
        let file: Value = serde_json::from_str(include_str!("testdata/segment_cases.json")).unwrap();
        let time = |v: &Value| v.as_i64().and_then(DateTime::<Utc>::from_timestamp_millis);
        let now = time(&file["now"]).unwrap();
        let strs = |v: &Value| -> Vec<String> { v.as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect() };
        let facts: Vec<Facts> = file["facts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| {
                let e = &f["extras"];
                Facts {
                    spent: f["spentPaise"].as_f64().unwrap(),
                    order_count: f["orderCount"].as_f64().unwrap(),
                    state_code: f["stateCode"].as_str().map(String::from),
                    tags: strs(&f["tags"]),
                    last_order_at: time(&f["lastOrderAt"]),
                    accepts_marketing: f["acceptsMarketing"].as_bool().unwrap(),
                    has_gstin: f["hasGstin"].as_bool().unwrap(),
                    extras: (!e.is_null()).then(|| Extras {
                        city: e["city"].as_str().map(String::from),
                        created_at: time(&e["createdAt"]),
                        first_order_at: time(&e["firstOrderAt"]),
                        product_ids: strs(&e["productIds"]),
                        cod_orders: e["codOrders"].as_f64().unwrap(),
                        rto_orders: e["rtoOrders"].as_f64().unwrap(),
                        abandoned_cart: e["abandonedCart"].as_bool().unwrap(),
                    }),
                }
            })
            .collect();
        let cases = file["cases"].as_array().unwrap();
        let mut failed = vec![];
        for (i, c) in cases.iter().enumerate() {
            let got = evaluate_segment(&facts[c[0].as_u64().unwrap() as usize], &c[1], now);
            let want = c[2].as_bool();
            if got.ok() != want {
                failed.push(format!("case {i}: rust {got:?}, ts {want:?}: {}", c[1]));
            }
        }
        println!("segment cases: {} of {} equal", cases.len() - failed.len(), cases.len());
        assert!(failed.is_empty(), "{}", failed.join("\n"));
    }
}
