//! What a run's steps read: the subject loaders (conditions/loaders.ts `loadSubject`), the rule
//! evaluator (conditions/evaluate.ts `evaluateRulesAt`) and merge tags (merge-tags.ts
//! `renderMergeTags`). Same SQL and the same JS value rules, so a condition's trace and a rendered
//! tag read exactly as TS writes them.

use super::definition::{len16, rule as is_rule, trim};
use crate::db::Cached;
use chrono::{TimeZone, Utc};
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

// ---- JS value helpers ---------------------------------------------------------------------------

/// `Date.prototype.toISOString`.
pub fn iso(d: chrono::DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn iso_ms(ms: i64) -> String {
    iso(Utc.timestamp_millis_opt(ms).single().unwrap_or_default())
}

/// `String(n)` for a JS number.
pub fn js_num(n: f64) -> String {
    if n.is_nan() {
        "NaN".into()
    } else if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i128)
    } else {
        format!("{n}")
    }
}

/// `String(v)`.
pub fn js_string(v: &Json) -> String {
    match v {
        Json::Null => "null".into(),
        Json::Bool(b) => b.to_string(),
        Json::Number(n) => js_num(n.as_f64().unwrap_or(0.0)),
        Json::String(s) => s.clone(),
        Json::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Json::Object(_) => "[object Object]".into(),
    }
}

/// `s.slice(0, n)` in UTF-16 units.
pub fn slice16(s: &str, n: usize) -> String {
    if len16(s) <= n {
        return s.to_string();
    }
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

/// `Date.parse` for the shapes the loaders and rules carry (ISO instants and dates).
fn date_parse(s: &str) -> Option<i64> {
    if let Ok(d) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(d.timestamp_millis());
    }
    if let Ok(d) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    for f in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(d) = chrono::NaiveDateTime::parse_from_str(s, f) {
            // A date-time without a zone is local time in JS: the worker runs in UTC.
            return Some(d.and_utc().timestamp_millis());
        }
    }
    None
}

// ---- loaders -----------------------------------------------------------------------------------

fn state_of(code: Option<String>) -> String {
    match code {
        Some(c) if !c.is_empty() => crate::order_notify::state_name(&c.to_uppercase()).map(String::from).unwrap_or(c),
        _ => String::new(),
    }
}

fn first_name(name: &Option<String>) -> String {
    name.as_deref().map(|n| trim(n).split(|c: char| c.is_whitespace()).next().unwrap_or("").to_string()).unwrap_or_default()
}

fn opt_iso(d: Option<chrono::DateTime<Utc>>) -> Json {
    d.map(|d| Json::String(iso(d))).unwrap_or(Json::Null)
}

fn tags(v: Option<Vec<String>>) -> Json {
    v.map(|t| json!(t)).unwrap_or(Json::Null)
}

async fn customer_data(tx: &Transaction<'_>, id: Option<Uuid>) -> anyhow::Result<Json> {
    let Some(id) = id else { return Ok(Json::Null) };
    let Some(c) = tx
        .q_opt(
            "select id, name, email, tags, accepts_marketing, accepts_whatsapp, unsubscribed_at is not null or anonymised_at is not null, default_address->>'stateCode', created_at from customer where id = $1",
            &[&id],
        )
        .await?
    else {
        return Ok(Json::Null);
    };
    let stats = tx
        .q_one(
            "select count(*)::int, coalesce(sum(total_paise), 0)::bigint from \"order\" where customer_id = $1 and status not in ('draft', 'cancelled') and is_test = false",
            &[&id],
        )
        .await?;
    let count: i32 = stats.get(0);
    let spent: i64 = stats.get(1);
    let name: Option<String> = c.get(1);
    let email: Option<String> = c.get(2);
    let gone: bool = c.get(6);
    let accepts: bool = c.get(4);
    let whatsapp: bool = c.get(5);
    Ok(json!({
        "id": c.get::<_, Uuid>(0).to_string(),
        "name": name.clone().unwrap_or_default(),
        "first_name": first_name(&name),
        "email": email.unwrap_or_default(),
        "tags": tags(c.get(3)),
        "order_count": count,
        "total_spent": spent,
        "has_ordered": count > 0,
        "email_consent": !gone && accepts,
        "whatsapp_consent": !gone && whatsapp,
        "accepts_marketing": accepts,
        "state": state_of(c.get(7)),
        "created_at": opt_iso(c.get(8)),
    }))
}

fn financial_status(payment: &str, status: &str) -> &'static str {
    match payment {
        "paid" => "paid",
        "partially_paid" => "partially_paid",
        "partially_refunded" => "partially_refunded",
        "refunded" => "refunded",
        "refund_needed" => "paid",
        _ if status == "cancelled" => "voided",
        _ => "pending",
    }
}

async fn fulfillment_status(tx: &Transaction<'_>, id: Uuid, f: &str) -> anyhow::Result<&'static str> {
    if matches!(f, "fulfilled" | "shipped" | "partially_delivered" | "delivered" | "returned") {
        return Ok("fulfilled");
    }
    let held = tx.q_opt("select id from fulfillment_order where order_id = $1 and (status = 'on_hold' or held_at is not null) limit 1", &[&id]).await?;
    if held.is_some() {
        return Ok("on_hold");
    }
    Ok(if f == "partially_fulfilled" { "partially_fulfilled" } else { "unfulfilled" })
}

async fn order_data(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<Option<Map<String, Json>>> {
    let Some(o) = tx
        .q_opt(
            "select id, number, email, total_paise, subtotal_paise, discount_paise, discount_code, payment_method, payment_status, status, fulfillment_status, shipping_address_id, tags, imported_from, placed_at, customer_id from \"order\" where id = $1",
            &[&id],
        )
        .await?
    else {
        return Ok(None);
    };
    let ship_id: Option<Uuid> = o.get(11);
    let ship = match ship_id {
        Some(s) => tx.q_opt("select state_code, city, pincode from address where id = $1", &[&s]).await?,
        None => None,
    };
    let lines = tx
        .q(
            "select l.title, p.title, v.sku, l.quantity, l.unit_price_paise, p.tags, p.product_type from order_line l left join variant v on v.id = l.variant_id left join product p on p.id = v.product_id where l.order_id = $1",
            &[&id],
        )
        .await?;
    let number: i32 = o.get(1);
    let discount: Option<String> = o.get(6);
    let method: Option<String> = o.get(7);
    let payment: String = o.get(8);
    let status: String = o.get(9);
    let fstatus: String = o.get(10);
    let items: i64 = lines.iter().map(|l| l.get::<_, i32>(3) as i64).sum();
    let line_items: Vec<Json> = lines
        .iter()
        .map(|l| {
            let product_title: Option<String> = l.get(1);
            let title: Option<String> = l.get(0);
            let t: Option<Vec<String>> = l.get(5);
            let kind: Option<String> = l.get(6);
            json!({
                "product_title": product_title.or(title).unwrap_or_default(),
                "sku": l.get::<_, Option<String>>(2).unwrap_or_default(),
                "quantity": l.get::<_, i32>(3),
                "price": l.get::<_, i32>(4),
                "product_tags": t.unwrap_or_default(),
                "product_type": kind.unwrap_or_default(),
            })
        })
        .collect();
    let customer = customer_data(tx, o.get(15)).await?;
    let mut out = Map::new();
    out.insert(
        "order".into(),
        json!({
            "id": o.get::<_, Uuid>(0).to_string(),
            "number": number.to_string(),
            "email": o.get::<_, Option<String>>(2).unwrap_or_default(),
            "total": o.get::<_, i32>(3),
            "subtotal": o.get::<_, i32>(4),
            "discount_total": o.get::<_, i32>(5),
            "discount_codes": discount.map(|d| vec![d]).unwrap_or_default(),
            "payment_method": method.clone().unwrap_or_default(),
            "is_cod": method.as_deref() == Some("cod"),
            "financial_status": financial_status(&payment, &status),
            "fulfillment_status": fulfillment_status(tx, id, &fstatus).await?,
            "shipping_state": state_of(ship.as_ref().and_then(|s| s.get(0))),
            "shipping_city": ship.as_ref().and_then(|s| s.get::<_, Option<String>>(1)).unwrap_or_default(),
            "shipping_pincode": ship.as_ref().and_then(|s| s.get::<_, Option<String>>(2)).unwrap_or_default(),
            "tags": tags(o.get(12)),
            "channel": o.get::<_, Option<String>>(13).unwrap_or_else(|| "online_store".into()),
            "item_count": items,
            "created_at": opt_iso(o.get(14)),
            "line_items": line_items,
            "customer": customer,
        }),
    );
    Ok(Some(out))
}

async fn product_data(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<Option<Map<String, Json>>> {
    let Some(p) = tx.q_opt("select id, title, handle, status, tags, product_type, vendor from product where id = $1", &[&id]).await? else {
        return Ok(None);
    };
    let price = tx.q_one("select min(price_paise) from variant where product_id = $1 and archived_at is null", &[&id]).await?;
    let stock = tx
        .q_one(
            "select coalesce(sum(i.on_hand - i.reserved), 0)::int from inventory_level i inner join variant v on v.id = i.variant_id where v.product_id = $1 and v.archived_at is null and i.fulfils_online = true",
            &[&id],
        )
        .await?;
    let collections = tx.q("select c.title from collection_product cp inner join collection c on c.id = cp.collection_id where cp.product_id = $1", &[&id]).await?;
    let min: Option<i32> = price.get(0);
    let mut out = Map::new();
    out.insert(
        "product".into(),
        json!({
            "id": p.get::<_, Uuid>(0).to_string(),
            "title": p.get::<_, String>(1),
            "handle": p.get::<_, String>(2),
            "status": p.get::<_, String>(3),
            "tags": tags(p.get(4)),
            "type": p.get::<_, Option<String>>(5).unwrap_or_default(),
            "vendor": p.get::<_, Option<String>>(6).unwrap_or_default(),
            "price": min,
            "total_stock": stock.get::<_, i32>(0),
            "collections": collections.iter().map(|c| c.get::<_, String>(0)).collect::<Vec<_>>(),
        }),
    );
    Ok(Some(out))
}

async fn cart_data(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<Option<Map<String, Json>>> {
    let Some(c) = tx.q_opt("select id, email, customer_name, customer_id from cart where id = $1", &[&id]).await? else {
        return Ok(None);
    };
    let totals = tx
        .q_one("select coalesce(sum(quantity * unit_price_paise), 0)::int, coalesce(sum(quantity), 0)::int from cart_line where cart_id = $1", &[&id])
        .await?;
    let name: Option<String> = c.get(2);
    let customer = customer_data(tx, c.get(3)).await?;
    let mut out = Map::new();
    out.insert(
        "cart".into(),
        json!({
            "id": c.get::<_, Uuid>(0).to_string(),
            "email": c.get::<_, Option<String>>(1).unwrap_or_default(),
            "name": name.clone().unwrap_or_default(),
            "first_name": first_name(&name),
            "total": totals.get::<_, i32>(0),
            "item_count": totals.get::<_, i32>(1),
            "customer": customer,
        }),
    );
    Ok(Some(out))
}

/// `loadSubject`: the subject's data plus `store`; None when the record is gone.
pub async fn load(tx: &Transaction<'_>, store: Uuid, kind: &str, id: Option<Uuid>) -> anyhow::Result<Option<Map<String, Json>>> {
    let known = matches!(kind, "order" | "customer" | "product" | "cart");
    let mut data = match (known, id) {
        (true, Some(id)) => {
            let d = match kind {
                "order" => order_data(tx, id).await?,
                "customer" => {
                    let c = customer_data(tx, Some(id)).await?;
                    (!c.is_null()).then(|| Map::from_iter([("customer".to_string(), c)]))
                }
                "product" => product_data(tx, id).await?,
                _ => cart_data(tx, id).await?,
            };
            match d {
                Some(d) => d,
                None => return Ok(None),
            }
        }
        _ => Map::new(),
    };
    let s = tx.q_opt("select name, timezone from store where id = $1", &[&store]).await?;
    let (name, zone) = s.map(|s| (s.get::<_, String>(0), s.get::<_, Option<String>>(1))).unwrap_or_default();
    data.insert("store".into(), json!({ "name": name, "timezone": zone.unwrap_or_else(|| "Asia/Kolkata".into()) }));
    Ok(Some(data))
}

/// `customerIdOf`.
pub async fn customer_id_of(tx: &Transaction<'_>, kind: &str, id: Option<Uuid>) -> anyhow::Result<Option<Uuid>> {
    let Some(id) = id else { return Ok(None) };
    Ok(match kind {
        "customer" => Some(id),
        "order" => tx.q_opt("select customer_id from \"order\" where id = $1", &[&id]).await?.and_then(|r| r.get(0)),
        "cart" => tx.q_opt("select customer_id from cart where id = $1", &[&id]).await?.and_then(|r| r.get(0)),
        _ => None,
    })
}

// ---- rules -------------------------------------------------------------------------------------

const MONEY: &[&str] = &[
    "order.total",
    "order.subtotal",
    "order.discount_total",
    "order.line_items.price",
    "order.customer.total_spent",
    "customer.total_spent",
    "product.price",
    "cart.total",
    "cart.customer.total_spent",
];

/// `CONDITION_FIELDS`: the field's type and whether it is a list field.
fn field_type(path: &str) -> Option<(&'static str, bool)> {
    let customer = |rest: &str| -> Option<&'static str> {
        Some(match rest {
            "tags" => "tags",
            "order_count" => "number",
            "total_spent" => "money",
            "has_ordered" | "email_consent" | "whatsapp_consent" | "accepts_marketing" => "boolean",
            "state" => "text",
            "created_at" => "date",
            _ => return None,
        })
    };
    for root in ["order.customer.", "customer.", "cart.customer."] {
        if let Some(rest) = path.strip_prefix(root) {
            return customer(rest).map(|t| (t, false));
        }
    }
    let t = match path {
        "order.number" | "order.payment_method" | "order.shipping_state" | "order.shipping_city" | "order.shipping_pincode" | "order.channel" => ("text", false),
        "order.total" | "order.subtotal" | "order.discount_total" => ("money", false),
        "order.discount_codes" | "order.tags" => ("tags", false),
        "order.is_cod" => ("boolean", false),
        "order.financial_status" | "order.fulfillment_status" => ("enum", false),
        "order.item_count" => ("number", false),
        "order.created_at" => ("date", false),
        "order.line_items.product_title" | "order.line_items.sku" | "order.line_items.product_type" => ("text", true),
        "order.line_items.quantity" => ("number", true),
        "order.line_items.price" => ("money", true),
        "order.line_items.product_tags" => ("tags", true),
        "product.status" => ("enum", false),
        "product.tags" | "product.collections" => ("tags", false),
        "product.type" | "product.vendor" => ("text", false),
        "product.price" => ("money", false),
        "product.total_stock" | "cart.item_count" => ("number", false),
        "cart.total" => ("money", false),
        _ => return None,
    };
    Some(t)
}

fn ops(t: &str) -> &'static [&'static str] {
    match t {
        "number" | "money" => &["eq", "neq", "gt", "gte", "lt", "lte"],
        "text" => &["eq", "neq", "contains", "not_contains", "starts_with", "is_empty", "is_not_empty"],
        "tags" => &["includes", "not_includes", "is_empty", "is_not_empty"],
        "boolean" => &["is_true", "is_false"],
        "date" => &["before", "after", "within_last_days", "older_than_days"],
        _ => &["is_one_of", "eq", "neq"],
    }
}

/// evaluate.ts `readPath`: the value (Null for undefined) and whether a list was crossed.
fn read_path(data: &Json, path: &str) -> (Option<Json>, bool) {
    let mut cur = Some(data.clone());
    let mut list = false;
    for key in path.split('.') {
        match cur {
            Some(Json::Array(items)) => {
                list = true;
                cur = Some(Json::Array(items.iter().map(|i| i.as_object().and_then(|o| o.get(key)).cloned().unwrap_or(Json::Null)).collect()));
            }
            Some(Json::Object(o)) => cur = o.get(key).cloned(),
            _ => return (None, list),
        }
    }
    (cur, list)
}

fn norm(v: &Option<Json>) -> String {
    match v {
        None | Some(Json::Null) => String::new(),
        Some(v) => trim(&js_string(v)).to_string(),
    }
}

fn lower(v: &Option<Json>) -> String {
    norm(v).to_lowercase()
}

fn to_number(v: &Option<Json>) -> Option<f64> {
    match v {
        Some(Json::Number(n)) => n.as_f64(),
        Some(Json::String(s)) if !trim(s).is_empty() => {
            let t = trim(s);
            let n = if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
                i64::from_str_radix(h, 16).ok().map(|n| n as f64)
            } else if t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')) {
                t.parse::<f64>().ok()
            } else {
                None
            };
            n.filter(|n| n.is_finite())
        }
        _ => None,
    }
}

fn as_list(v: &Option<Json>) -> Vec<Option<Json>> {
    match v {
        Some(Json::Array(a)) => a.iter().map(|x| Some(x.clone())).collect(),
        None | Some(Json::Null) => vec![],
        Some(Json::String(s)) if s.is_empty() => vec![],
        Some(x) => vec![Some(x.clone())],
    }
}

fn zone(name: &str) -> chrono_tz::Tz {
    name.parse().unwrap_or(chrono_tz::Asia::Kolkata)
}

fn offset_ms(at: i64, tz: chrono_tz::Tz) -> i64 {
    use chrono::Offset;
    let d = Utc.timestamp_millis_opt(at).single().unwrap_or_default();
    tz.offset_from_utc_datetime(&d.naive_utc()).fix().local_minus_utc() as i64 * 1000
}

fn rule_date(v: &Option<Json>, tz: &str) -> Option<(i64, i64)> {
    let s = norm(v);
    let date_only = s.len() == 10 && regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("date").is_match(&s);
    if date_only {
        if let Some(utc_midnight) = date_parse(&s) {
            let z = zone(tz);
            let start = utc_midnight - offset_ms(utc_midnight, z);
            // startOfDay(start, zone, 1): the wall day of `start`, one day later.
            let wall = start + offset_ms(start, z);
            let midnight = wall - wall.rem_euclid(86_400_000);
            return Some((start, midnight + 86_400_000 - offset_ms(start, z)));
        }
    }
    date_parse(&s).map(|t| (t, t))
}

fn actual_date(v: &Option<Json>) -> Option<i64> {
    match v {
        Some(Json::String(s)) if !s.is_empty() => date_parse(s),
        _ => None,
    }
}

struct Ctx<'a> {
    now: i64,
    tz: &'a str,
}

fn compare_number(op: &str, a: &Option<Json>, e: &Option<Json>) -> bool {
    let (a, e) = (to_number(a), to_number(e));
    if op == "neq" {
        return match (a, e) {
            (Some(a), Some(e)) => a != e,
            _ => true,
        };
    }
    let (Some(a), Some(e)) = (a, e) else { return false };
    match op {
        "eq" => a == e,
        "gt" => a > e,
        "gte" => a >= e,
        "lt" => a < e,
        "lte" => a <= e,
        _ => false,
    }
}

fn compare_text(op: &str, a: &Option<Json>, e: &Option<Json>) -> bool {
    let (a, e) = (lower(a), lower(e));
    match op {
        "eq" => a == e,
        "neq" => a != e,
        "contains" => !e.is_empty() && a.contains(&e),
        "not_contains" => e.is_empty() || !a.contains(&e),
        "starts_with" => !e.is_empty() && a.starts_with(&e),
        "is_empty" => a.is_empty(),
        "is_not_empty" => !a.is_empty(),
        _ => false,
    }
}

fn compare_tags(op: &str, a: &Option<Json>, e: &Option<Json>, q: &str) -> bool {
    let have: std::collections::HashSet<String> = as_list(a).iter().map(lower).filter(|s| !s.is_empty()).collect();
    if op == "is_empty" {
        return have.is_empty();
    }
    if op == "is_not_empty" {
        return !have.is_empty();
    }
    let wanted: Vec<String> = as_list(e).iter().map(lower).filter(|s| !s.is_empty()).collect();
    if wanted.is_empty() {
        return false;
    }
    match op {
        "includes" => match q {
            "all" => wanted.iter().all(|t| have.contains(t)),
            "none" => !wanted.iter().any(|t| have.contains(t)),
            _ => wanted.iter().any(|t| have.contains(t)),
        },
        "not_includes" => !wanted.iter().any(|t| have.contains(t)),
        _ => false,
    }
}

fn compare_date(op: &str, a: &Option<Json>, e: &Option<Json>, ctx: &Ctx) -> bool {
    let Some(a) = actual_date(a) else { return false };
    let day = 86_400_000f64;
    if op == "within_last_days" || op == "older_than_days" {
        let Some(days) = to_number(e).filter(|d| *d >= 0.0) else { return false };
        let a = a as f64;
        let now = ctx.now as f64;
        return if op == "within_last_days" { a <= now && a >= now - days * day } else { a < now - days * day };
    }
    let Some((start, end)) = rule_date(e, ctx.tz) else { return false };
    match op {
        "before" => a < start,
        "after" => a >= end,
        _ => false,
    }
}

fn compare_enum(op: &str, a: &Option<Json>, e: &Option<Json>) -> bool {
    let a = norm(a);
    match op {
        "is_one_of" => as_list(e).iter().map(norm).any(|x| x == a),
        "eq" => a == norm(e),
        "neq" => a != norm(e),
        _ => false,
    }
}

fn compare_one(t: &str, op: &str, value: &Option<Json>, actual: &Option<Json>, q: &str, ctx: &Ctx) -> bool {
    match t {
        "number" | "money" => compare_number(op, actual, value),
        "text" => compare_text(op, actual, value),
        "tags" => compare_tags(op, actual, value, q),
        "boolean" => {
            let a = matches!(actual, Some(Json::Bool(true))) || matches!(actual, Some(Json::String(s)) if s == "true");
            match op {
                "is_true" => a,
                "is_false" => !a,
                _ => false,
            }
        }
        "date" => compare_date(op, actual, value, ctx),
        _ => compare_enum(op, actual, value),
    }
}

fn infer_type(op: &str, actual: &Option<Json>) -> &'static str {
    let fits = |t: &str| ops(t).contains(&op);
    if fits("date") && !fits("text") {
        return "date";
    }
    if fits("boolean") {
        return "boolean";
    }
    if op == "is_one_of" {
        return "enum";
    }
    if op == "includes" || op == "not_includes" || matches!(actual, Some(Json::Array(_))) {
        return "tags";
    }
    if matches!(actual, Some(Json::Number(_))) && fits("number") {
        return "number";
    }
    "text"
}

fn evaluate_rule(r: &Map<String, Json>, data: &Json, ctx: &Ctx, trace: &mut Vec<Json>) -> bool {
    let field = trim(r.get("field").and_then(Json::as_str).unwrap_or("")).to_string();
    let op = r.get("op").and_then(Json::as_str).unwrap_or("");
    let (value, list) = read_path(data, &field);
    let descriptor = field_type(&field);
    let t = descriptor.map(|d| d.0).unwrap_or_else(|| infer_type(op, &value));
    let q = r.get("quantifier").and_then(Json::as_str).unwrap_or("any");
    let expected = r.get("value").cloned();
    let mut pass = false;
    if ops(t).contains(&op) {
        if descriptor.is_some_and(|d| d.1) || (list && t != "tags") {
            let items = as_list(&value);
            let one = |item: &Option<Json>| compare_one(t, op, &expected, item, "any", ctx);
            pass = match q {
                "all" => !items.is_empty() && items.iter().all(one),
                "none" => !items.iter().any(one),
                _ => items.iter().any(one),
            };
        } else {
            pass = compare_one(t, op, &expected, &value, q, ctx);
        }
    }
    let mut t = Map::new();
    t.insert("field".into(), json!(field));
    t.insert("op".into(), json!(op));
    if let Some(e) = expected {
        t.insert("expected".into(), e);
    }
    t.insert("actual".into(), value.unwrap_or(Json::Null));
    t.insert("pass".into(), json!(pass));
    trace.push(Json::Object(t));
    pass
}

fn evaluate_group(g: &Json, data: &Json, ctx: &Ctx, trace: &mut Vec<Json>) -> bool {
    let empty = vec![];
    let rules = g.get("rules").and_then(Json::as_array).unwrap_or(&empty);
    let results: Vec<bool> = rules
        .iter()
        .map(|r| if is_rule(r) { evaluate_rule(r.as_object().expect("rule"), data, ctx, trace) } else { evaluate_group(r, data, ctx, trace) })
        .collect();
    if results.is_empty() {
        return true;
    }
    if g.get("join").and_then(Json::as_str) == Some("and") {
        results.iter().all(|b| *b)
    } else {
        results.iter().any(|b| *b)
    }
}

/// `evaluateRules(rules, data)`: pass and the trace of every rule, in order.
pub fn evaluate(rules: &Json, data: &Map<String, Json>, now: i64) -> (bool, Vec<Json>) {
    let tz = data.get("store").and_then(|s| s.get("timezone")).and_then(Json::as_str).unwrap_or("Asia/Kolkata").to_string();
    let ctx = Ctx { now, tz: &tz };
    let mut trace = vec![];
    let doc = Json::Object(data.clone());
    let pass = evaluate_group(rules, &doc, &ctx, &mut trace);
    (pass, trace)
}

// ---- merge tags --------------------------------------------------------------------------------

/// merge-tags.ts `readPath` (no list flag; a non-object list item reads undefined).
fn tag_path(data: &Json, path: &str) -> Option<Json> {
    let mut cur = Some(data.clone());
    for key in path.split('.') {
        match cur {
            Some(Json::Array(items)) => {
                cur = Some(Json::Array(items.iter().map(|i| i.as_object().and_then(|o| o.get(key)).cloned().unwrap_or(Json::Null)).collect()));
            }
            Some(Json::Object(o)) => cur = o.get(key).cloned(),
            _ => return None,
        }
    }
    cur
}

fn display(path: &str, v: &Json) -> String {
    match v {
        Json::Null => String::new(),
        Json::Array(a) => a.iter().map(|x| display(path, x)).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", "),
        Json::Number(n) if MONEY.contains(&path) => crate::order_notify::format_inr(n.as_f64().unwrap_or(0.0) as i64),
        Json::Object(_) => String::new(),
        other => js_string(other),
    }
}

/// `renderMergeTags(template, data)`.
pub fn render(template: &str, data: &Map<String, Json>) -> String {
    static TAG: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = TAG.get_or_init(|| regex::Regex::new(r"\{([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+)\}").expect("tag"));
    let doc = Json::Object(data.clone());
    re.replace_all(template, |c: &regex::Captures| {
        let path = &c[1];
        tag_path(&doc, path).map(|v| display(path, &v)).unwrap_or_default()
    })
    .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules_like_js() {
        let data = json!({
            "order": { "total": 150000, "tags": ["VIP", "cod"], "line_items": [{ "sku": "A-1", "quantity": 2 }, { "sku": "B-2", "quantity": 1 }], "created_at": "2026-12-20T10:00:00.000Z", "is_cod": true },
            "store": { "timezone": "Asia/Kolkata" }
        });
        let data = data.as_object().unwrap().clone();
        let now = date_parse("2026-12-25T00:00:00.000Z").unwrap();
        let g = |rules: Json| json!({ "join": "and", "rules": rules });
        assert!(evaluate(&g(json!([{ "field": "order.total", "op": "gte", "value": "150000" }])), &data, now).0);
        assert!(evaluate(&g(json!([{ "field": "order.tags", "op": "includes", "value": ["vip"] }])), &data, now).0);
        assert!(evaluate(&g(json!([{ "field": "order.line_items.sku", "op": "starts_with", "value": "b" }])), &data, now).0);
        assert!(!evaluate(&g(json!([{ "field": "order.line_items.quantity", "op": "gt", "value": 1, "quantifier": "all" }])), &data, now).0);
        assert!(evaluate(&g(json!([{ "field": "order.created_at", "op": "within_last_days", "value": 7 }])), &data, now).0);
        assert!(evaluate(&g(json!([{ "field": "order.created_at", "op": "before", "value": "2026-12-21" }])), &data, now).0);
        assert!(!evaluate(&g(json!([{ "field": "order.created_at", "op": "after", "value": "2026-12-20" }])), &data, now).0);
        assert!(evaluate(&g(json!([{ "field": "order.is_cod", "op": "is_true" }])), &data, now).0);
        let (_, trace) = evaluate(&g(json!([{ "field": "order.is_cod", "op": "is_true" }])), &data, now);
        assert_eq!(trace[0].to_string(), r#"{"field":"order.is_cod","op":"is_true","actual":true,"pass":true}"#);
        assert_eq!(render("Hi {order.total} {order.line_items.sku} {order.nope.x}", &data), "Hi ₹1,500 A-1, B-2 ");
    }
}
