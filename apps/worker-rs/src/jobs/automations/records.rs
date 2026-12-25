//! The other database-only step actions: order hold and release (actions/order.ts with
//! order/fulfillment-hold.ts), manual collections add / remove (actions/records.ts with
//! collections/members.ts `appendToCollections`), and extra fields (`*.set_metafield` with
//! metaobjects/service.ts `setMetafields` and metaobjects/validate.ts) for the plain value types.
//! Fields of other types (references, rich text, money, groups, ...) and `order.cancel` (stock,
//! store credit, gift cards, discount uses, status recompute) stay in TS: `step.rs` hands them over.

use super::definition::{len16, trim};
use super::step::{gone, note_on_order, outbox, subject_id, ActCtx, ActErr, ActResult};
use super::subject::{self, js_num};
use crate::db::Cached;
use crate::jobs::member_alerts::at;
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

/// Extra-field types Rust sets itself.
pub const PLAIN_FIELD_TYPES: &[&str] = &["single_line_text", "multi_line_text", "number_integer", "number_decimal", "boolean", "date", "url"];

fn s<'a>(c: &'a Json, k: &str) -> Option<&'a str> {
    c.get(k).and_then(Json::as_str)
}

/// zod `z.uuid()`.
pub fn zod_uuid(v: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").expect("uuid")
    })
    .is_match(v)
}

/// The action's `configSchema.safeParse(config).success`.
pub fn config_ok(action: &str, o: &Map<String, Json>) -> bool {
    match action {
        "order.hold" => match o.get("reason") {
            None => true,
            Some(Json::String(r)) => len16(trim(r)) <= 200,
            Some(_) => false,
        },
        "order.release" => o.is_empty(),
        "collection.add_product" | "collection.remove_product" => o.get("collectionId").and_then(Json::as_str).is_some_and(zod_uuid),
        _ => {
            let id = |k: &str| o.get(k).and_then(Json::as_str).is_some_and(|v| (1..=60).contains(&len16(trim(v))));
            id("namespace") && id("key") && o.get("value").and_then(Json::as_str).is_some_and(|v| len16(v) <= 5000)
        }
    }
}

fn parcels(n: usize) -> String {
    format!("{n} parcel{}", if n > 1 { "s" } else { "" })
}

async fn locked_order(tx: &Transaction<'_>, id: Uuid) -> Result<Option<String>, ActErr> {
    Ok(tx.q_opt("select status from \"order\" where id = $1 for update", &[&id]).await?.map(|r| r.get(0)))
}

pub async fn hold(tx: &Transaction<'_>, ctx: &ActCtx<'_>, config: &Json) -> Result<ActResult, ActErr> {
    let order = subject_id(ctx, "an order")?;
    let Some(status) = locked_order(tx, order).await? else { return Err(gone("order")) };
    let nothing = || ActResult { summary: Some("Nothing left to hold".into()), ..Default::default() };
    if status == "draft" || status == "cancelled" {
        return Ok(nothing());
    }
    let reason = trim(&subject::render(trim(s(config, "reason").unwrap_or("")), ctx.data)).to_string();
    let when = at(ctx.now);
    let stored: Option<&str> = (!reason.is_empty()).then_some(reason.as_str());
    let held: Vec<String> = tx
        .q(
            "update fulfillment_order set held_at = $2, hold_reason = $3, hold_code = null, held_by = null, updated_at = $2 where order_id = $1 and status in ('open', 'on_hold') and held_at is null returning id",
            &[&order, &when, &stored],
        )
        .await?
        .iter()
        .map(|r| r.get::<_, Uuid>(0).to_string())
        .collect();
    if held.is_empty() {
        return Ok(nothing());
    }
    let what = if reason.is_empty() { "Fulfilment held".to_string() } else { format!("Fulfilment held: {reason}") };
    note_on_order(tx, ctx, order, &what).await?;
    Ok(ActResult { summary: Some(format!("Held {}", parcels(held.len()))), output: Some(json!({ "heldParcelIds": held, "reason": reason })), changed: vec![] })
}

pub async fn release(tx: &Transaction<'_>, ctx: &ActCtx<'_>) -> Result<ActResult, ActErr> {
    let order = subject_id(ctx, "an order")?;
    if locked_order(tx, order).await?.is_none() {
        return Err(gone("order"));
    }
    let released: Vec<String> = tx
        .q(
            "update fulfillment_order set held_at = null, hold_reason = null, hold_code = null, held_by = null, updated_at = $2 where order_id = $1 and held_at is not null returning id",
            &[&order, &at(ctx.now)],
        )
        .await?
        .iter()
        .map(|r| r.get::<_, Uuid>(0).to_string())
        .collect();
    if released.is_empty() {
        return Ok(ActResult { summary: Some("Nothing on hold".into()), ..Default::default() });
    }
    note_on_order(tx, ctx, order, "Fulfilment released").await?;
    Ok(ActResult { summary: Some(format!("Released {}", parcels(released.len()))), output: Some(json!({ "releasedParcelIds": released })), changed: vec![] })
}

pub async fn collection(tx: &Transaction<'_>, ctx: &ActCtx<'_>, add: bool, config: &Json) -> Result<ActResult, ActErr> {
    let product = subject_id(ctx, "a product")?;
    let cid: Uuid = s(config, "collectionId").unwrap_or("").parse().map_err(|_| ActErr::stop("The collection no longer exists"))?;
    let Some(c) = tx.q_opt("select id, title, kind from collection where id = $1", &[&cid]).await? else {
        return Err(ActErr::stop("The collection no longer exists"));
    };
    let title: String = c.get(1);
    let kind: String = c.get(2);
    if kind != "manual" {
        return Err(ActErr::stop(format!("{title} picks its products by rules; only manual collections can be changed here")));
    }
    let changed = vec![("collection".to_string(), cid)];
    let done = if add {
        let last: Option<i32> = tx.q_opt("select max(position) from collection_product where collection_id = $1 group by collection_id", &[&cid]).await?.and_then(|r| r.get(0));
        let position = last.unwrap_or(-1) + 1;
        tx.q_opt(
            "insert into collection_product (id, store_id, collection_id, product_id, position) values ($1, $2, $3, $4, $5) on conflict do nothing returning collection_id",
            &[&Uuid::now_v7(), &ctx.store, &cid, &product, &position],
        )
        .await?
        .is_some()
    } else {
        !tx.q("delete from collection_product where collection_id = $1 and product_id = $2 returning id", &[&cid, &product]).await?.is_empty()
    };
    if !done {
        let summary = if add { format!("Already in {title}") } else { format!("Not in {title}") };
        return Ok(ActResult { summary: Some(summary), ..Default::default() });
    }
    outbox(tx, ctx.store, "catalog.products_changed", json!({ "productIds": [product.to_string()] })).await?;
    outbox(tx, ctx.store, "product.updated", json!({ "productId": product.to_string(), "automation": ctx.cause })).await?;
    let summary = if add { format!("Added to {title}") } else { format!("Removed from {title}") };
    Ok(ActResult { summary: Some(summary), output: Some(json!({ "collection": title })), changed })
}

// ---- extra fields ------------------------------------------------------------------------------

/// `metafieldInput` (the JSON types never reach Rust).
fn field_input(text: &str, list: bool) -> Json {
    let t = trim(text).to_string();
    if !list {
        return Json::String(t);
    }
    if t.starts_with('[') {
        return serde_json::from_str(&t).unwrap_or(Json::String(t));
    }
    static SPLIT: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = SPLIT.get_or_init(|| regex::Regex::new(r"\r?\n|,").expect("split"));
    Json::Array(re.split(&t).map(trim).filter(|x| !x.is_empty()).map(|x| Json::String(x.to_string())).collect())
}

fn is_empty_value(v: &Json) -> bool {
    match v {
        Json::Null => true,
        Json::String(s) => trim(s).is_empty(),
        Json::Array(a) => a.iter().all(is_empty_value),
        Json::Object(o) => !o.contains_key("root") && o.values().all(is_empty_value),
        _ => false,
    }
}

/// A JS number as JSON (an integral one without the `.0`).
fn num_json(n: f64) -> Json {
    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

fn to_number(v: &Json) -> Option<f64> {
    match v {
        Json::Number(n) => n.as_f64().filter(|n| n.is_finite()),
        Json::String(s) => {
            let t = trim(s);
            static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
            let re = RE.get_or_init(|| regex::Regex::new(r"^-?\d+(\.\d+)?$").expect("num"));
            if re.is_match(t) {
                t.parse::<f64>().ok()
            } else {
                None
            }
        }
        _ => None,
    }
}

fn check_bounds(n: f64, rules: &Json) -> Option<String> {
    if let Some(min) = rules.get("min").and_then(Json::as_f64) {
        if n < min {
            return Some(format!("must be at least {}", js_num(min)));
        }
    }
    if let Some(max) = rules.get("max").and_then(Json::as_f64) {
        if n > max {
            return Some(format!("must be at most {}", js_num(max)));
        }
    }
    None
}

fn check_text(s: &str, hard: usize, rules: &Json, choices: bool) -> Option<String> {
    let max = rules.get("maxLength").and_then(Json::as_f64).map(|m| (m as usize).min(hard)).unwrap_or(hard);
    if len16(s) > max {
        return Some(format!("must be {max} characters or fewer"));
    }
    if let Some(min) = rules.get("minLength").and_then(Json::as_f64) {
        if (len16(s) as f64) < min {
            return Some(format!("must be at least {} characters", js_num(min)));
        }
    }
    if choices {
        if let Some(list) = rules.get("choices").and_then(Json::as_array).filter(|l| !l.is_empty()) {
            if !list.iter().any(|c| c.as_str() == Some(s)) {
                let words: Vec<String> = list.iter().map(subject::js_string).collect();
                return Some(format!("must be one of {}", words.join(", ")));
            }
        }
    }
    None
}

fn real_date(s: &str) -> bool {
    s.len() == 10 && regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("date").is_match(s) && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

fn validate_item(kind: &str, v: &Json, rules: &Json) -> Result<Json, String> {
    match kind {
        "single_line_text" => {
            let Json::String(raw) = v else { return Err("must be text".into()) };
            let t = trim(raw);
            if t.contains('\r') || t.contains('\n') {
                return Err("must be a single line".into());
            }
            check_text(t, 5_000, rules, true).map_or(Ok(json!(t)), Err)
        }
        "multi_line_text" => {
            let Json::String(raw) = v else { return Err("must be text".into()) };
            let t = raw.replace("\r\n", "\n");
            let t = trim(&t);
            check_text(t, 65_000, rules, false).map_or(Ok(json!(t)), Err)
        }
        "number_integer" => {
            let n = to_number(v).filter(|n| n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0).ok_or("must be a whole number")?;
            check_bounds(n, rules).map_or(Ok(num_json(n)), Err)
        }
        "number_decimal" => {
            let n = to_number(v).ok_or("must be a number")?;
            check_bounds(n, rules).map_or(Ok(num_json(n)), Err)
        }
        "boolean" => match v {
            Json::Bool(b) => Ok(json!(b)),
            Json::String(s) if s == "true" || s == "false" => Ok(json!(s == "true")),
            _ => Err("must be yes or no".into()),
        },
        "date" => {
            let Json::String(raw) = v else { return Err("needs a date, like 2026-01-31".into()) };
            let t = trim(raw);
            if !real_date(t) {
                return Err("needs a date, like 2026-01-31".into());
            }
            if let Some(min) = rules.get("min").and_then(Json::as_str) {
                if t < min {
                    return Err(format!("must be on or after {min}"));
                }
            }
            if let Some(max) = rules.get("max").and_then(Json::as_str) {
                if t > max {
                    return Err(format!("must be on or before {max}"));
                }
            }
            Ok(json!(t))
        }
        _ => {
            let Json::String(raw) = v else { return Err("must be a link".into()) };
            let t = trim(raw);
            if len16(t) > 2_048 {
                return Err("is too long".into());
            }
            match reqwest::Url::parse(t) {
                Ok(u) if u.scheme() == "http" || u.scheme() == "https" => Ok(json!(t)),
                Ok(_) => Err("must start with http:// or https://".into()),
                Err(_) => Err("must be a full link, like https://example.com".into()),
            }
        }
    }
}

/// `validateFieldValue({ ...def, required: false }, raw)`: the clean value (Null = clear it).
fn validate_field(name: &str, kind: &str, list: bool, rules: &Json, raw: &Json) -> Result<Json, String> {
    if is_empty_value(raw) {
        return Ok(Json::Null);
    }
    let no_list = matches!(kind, "boolean" | "rich_text" | "multi_line_text" | "group");
    if list && !no_list {
        let Json::Array(all) = raw else { return Err(format!("{name} must be a list")) };
        let items: Vec<&Json> = all.iter().filter(|v| !is_empty_value(v)).collect();
        let max = rules.get("maxItems").and_then(Json::as_f64).map(|m| m.min(250.0)).unwrap_or(250.0);
        if items.len() as f64 > max {
            return Err(format!("{name} can hold at most {} items", js_num(max)));
        }
        let mut out = vec![];
        for item in items {
            out.push(validate_item(kind, item, rules).map_err(|e| format!("{name} {e}"))?);
        }
        return Ok(Json::Array(out));
    }
    if raw.is_array() {
        return Err(format!("{name} must be a single value"));
    }
    validate_item(kind, raw, rules).map_err(|e| format!("{name} {e}"))
}

pub struct FieldDef {
    id: Uuid,
    namespace: String,
    key: String,
    name: String,
    pub kind: String,
    list: bool,
    validations: Json,
}

/// `definitionFor`.
pub async fn field_def(tx: &Transaction<'_>, owner: &str, config: &Json) -> Result<Option<FieldDef>, ActErr> {
    let ns = trim(s(config, "namespace").unwrap_or("")).to_string();
    let key = trim(s(config, "key").unwrap_or("")).to_string();
    let row = tx
        .q_opt("select id, namespace, key, name, type, list, validations from metafield_definition where owner_type = $1 and namespace = $2 and key = $3", &[&owner, &ns, &key])
        .await?;
    Ok(row.map(|r| FieldDef { id: r.get(0), namespace: r.get(1), key: r.get(2), name: r.get(3), kind: r.get(4), list: r.get(5), validations: r.get(6) }))
}

pub async fn set_field(tx: &Transaction<'_>, ctx: &ActCtx<'_>, owner: &str, config: &Json) -> Result<ActResult, ActErr> {
    let owner_id = if owner == "customer" {
        subject::customer_id_of(tx, &ctx.subject_type, ctx.subject_id).await?
    } else {
        Some(subject_id(ctx, &format!("an {}", if owner == "order" { "order" } else { "product" }))?)
    };
    let Some(owner_id) = owner_id else {
        return Ok(ActResult { summary: Some(format!("No {owner} to update")), ..Default::default() });
    };
    let Some(def) = field_def(tx, owner, config).await? else {
        return Err(ActErr::stop(format!(
            "There is no {owner} field {}.{}. Add it in Settings → Custom data",
            trim(s(config, "namespace").unwrap_or("")),
            trim(s(config, "key").unwrap_or(""))
        )));
    };
    let input = field_input(&subject::render(s(config, "value").unwrap_or(""), ctx.data), def.list);
    let read = "select value from metafield where definition_id = $1 and owner_id = $2";
    let before: Option<Json> = tx.q_opt(read, &[&def.id, &owner_id]).await?.map(|r| r.get(0));
    // setMetafields: the owner, then the value, then the write.
    let table = match owner {
        "order" => "select id from \"order\" where id = $1",
        "customer" => "select id from customer where id = $1",
        _ => "select id from product where id = $1",
    };
    if tx.q_opt(table, &[&owner_id]).await?.is_none() {
        return Err(ActErr::stop(format!("This {owner} no longer exists")));
    }
    let value = validate_field(&def.name, &def.kind, def.list, &def.validations, &input).map_err(ActErr::stop)?;
    if value.is_null() {
        tx.exec("delete from metafield where definition_id = $1 and owner_id = $2", &[&def.id, &owner_id]).await?;
    } else {
        tx.exec(
            "insert into metafield (id, store_id, definition_id, owner_type, owner_id, value) values ($1, $2, $3, $4, $5, $6) \
             on conflict (definition_id, owner_id) do update set value = excluded.value, updated_at = $7",
            &[&Uuid::now_v7(), &ctx.store, &def.id, &owner, &owner_id, &value, &at(ctx.now)],
        )
        .await?;
    }
    let after: Option<Json> = tx.q_opt(read, &[&def.id, &owner_id]).await?.map(|r| r.get(0));
    let field = format!("{}.{}", def.namespace, def.key);
    let text = |v: &Option<Json>| v.as_ref().map(|j| j.to_string());
    if text(&before) == text(&after) {
        return Ok(ActResult { summary: Some(format!("{field} already had this value")), ..Default::default() });
    }
    if owner == "order" {
        note_on_order(tx, ctx, owner_id, &format!("{} set", def.name)).await?;
    }
    let changed = if owner == "customer" && ctx.subject_type != "customer" { vec![("customer".to_string(), owner_id)] } else { vec![] };
    Ok(ActResult { summary: Some(format!("Set {field}")), output: Some(json!({ "field": field, "value": after.unwrap_or(Json::Null) })), changed })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn field_values_like_ts() {
        let r = json!({ "min": 1, "max": 10 });
        assert_eq!(validate_field("Qty", "number_integer", false, &r, &json!(" 4 ")), Ok(json!(4)));
        assert_eq!(validate_field("Qty", "number_integer", false, &r, &json!("40")), Err("Qty must be at most 10".into()));
        assert_eq!(validate_field("W", "number_decimal", false, &json!({}), &json!("1.50")), Ok(json!(1.5)));
        assert_eq!(validate_field("L", "number_integer", true, &json!({}), &field_input("1, 2,\n3", true)), Ok(json!([1, 2, 3])));
        assert_eq!(validate_field("B", "boolean", true, &json!({}), &field_input("true", true)), Err("B must be a single value".into()));
        assert_eq!(validate_field("D", "date", false, &json!({}), &json!("2026-02-30")), Err("D needs a date, like 2026-01-31".into()));
        assert_eq!(validate_field("U", "url", false, &json!({}), &json!("ftp://x")), Err("U must start with http:// or https://".into()));
        assert_eq!(validate_field("T", "single_line_text", false, &json!({ "choices": ["a", "b"] }), &json!("c")), Err("T must be one of a, b".into()));
        assert_eq!(validate_field("T", "single_line_text", false, &json!({}), &json!("  ")), Ok(Json::Null));
        assert!(zod_uuid("01940000-0000-7000-8000-000000000001") && !zod_uuid("01940000-0000-0000-0000-000000000001"));
    }
}
