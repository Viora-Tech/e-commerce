//! Shipway (packages/shipping-shipway): `validateConfig`, the rate card (`quoteOptions`,
//! `quoteRate`), own courier accounts (`ownAccounts`), `checkServiceability`, booking
//! (`createShipment`, one `v2orders` call), tracking (`trackMany`, `track`), `cancel`,
//! `schedulePickup` (manifest, then one `createpickup` per carrier and payment type),
//! `createReturnPickup` and `verifyCredentials`. Auth is HTTP Basic (email : License Key).
//!
//! Not ported (the trait default hands back): the webhook (`parseWebhook` is not on the trait),
//! and anything about money (`listPickupLocations` is ported for the Connect page test). Shipway has no NDR action,
//! label download, push-order step or saved-order cancel in TS either.
//!
//! Every value TS coerces (`String(x)`, `Number(x)`, `Math.round`, `toFixed(2)`, truthiness,
//! `JSON.stringify` key order) is mirrored; a shape where TS would throw a TypeError (a `null`
//! answer, a number where it calls `.trim()`) hands back to TS instead of guessing.
//!
//! Behaviour that differs only in request count: TS shares identical rate-card asks that are in
//! flight at the same moment (`ShipwayRateCard.inflight`); here each call asks for itself. The
//! answers are the same.

use super::courier_core::{courier_fetch, courier_json, enc, request, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS};
use super::courier_delhivery::{base_url_problem, courier_time_to_iso};
use base64::Engine;
use chrono::{DateTime, Utc};
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::sync::Mutex;

const ID: &str = "shipway";
const LABEL: &str = "Shipway";
/// `SHIPWAY_BASE_URL`.
const BASE_URL: &str = "https://app.shipway.com/api";
/// `SHIPWAY_TRACK_BATCH`.
const TRACK_BATCH: usize = 100;
/// `ORDER_ID_TRIES`.
const ORDER_ID_TRIES: usize = 3;
/// `ASSUMED_WEIGHT_GRAMS`.
const ASSUMED_WEIGHT_GRAMS: f64 = 500.0;
/// `SHIPWAY_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "pickup", "manifest", "tracking", "webhook", "cancel", "reverse_pickup"];
const NO_AWB_ATTEMPT: &str = "Shipway saved the order but did not assign a courier or give an AWB. In Shipway, check the wallet balance, that the pickup warehouse is active, and that the chosen courier serves this PIN code and weight.";
const AUTO_PICKUP_ID: &str = "Assigned by Shipway automatically";
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[
            ("email", false),
            ("licenseKey", true),
            ("warehouseId", false),
            ("returnWarehouseId", false),
            ("originPincode", false),
            ("returnReasonId", false),
            ("webhookSecret", true),
            ("baseUrl", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct Shipway {
    email: String,
    license_key: String,
    warehouse_id: String,
    return_warehouse_id: Option<String>,
    origin_pincode: String,
    return_reason_id: Option<String>,
    base: String,
    /// `ownAccountsAsk`: one `getcarrier` answer for this provider's life (a failure is not kept).
    own: Mutex<Option<Vec<Value>>>,
}

// ---- JS semantics -----------------------------------------------------------------------------

/// JS `\s` (WhiteSpace + LineTerminator).
fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn js_trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("shipway: {}", why.into()))
}

fn rejected(message: String, reason: Option<String>) -> CourierErr {
    CourierErr::Courier { kind: Kind::Rejected, provider: ID.to_string(), message, status: None, detail: None, reason }
}

/// JS truthiness of a property (absent = undefined).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `String(n)` for a JS number.
fn js_num(n: f64) -> String {
    if n.is_nan() {
        return "NaN".into();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if n == 0.0 {
        return "0".into();
    }
    if (1e-6..1e21).contains(&n.abs()) {
        return format!("{n}");
    }
    let e = format!("{n:e}");
    match e.split_once('e') {
        Some((m, x)) if !x.starts_with('-') => format!("{m}e+{x}"),
        _ => e,
    }
}

/// A JS number as JSON carries it (whole numbers without ".0").
fn num_v(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() <= MAX_SAFE {
        json!(n as i64)
    } else {
        json!(n)
    }
}

/// `String(v)`.
fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => js_num(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `String(v)` for a property that may be absent (`"undefined"`).
fn js_string_opt(v: Option<&Value>) -> String {
    v.map(js_string).unwrap_or_else(|| "undefined".into())
}

/// `Number(s)` for a string.
fn js_str_to_num(s: &str) -> CResult<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return Ok(0.0);
    }
    match t {
        "Infinity" | "+Infinity" => return Ok(f64::INFINITY),
        "-Infinity" => return Ok(f64::NEG_INFINITY),
        _ => {}
    }
    let b = t.as_bytes();
    if b.len() > 1 && b[0] == b'0' && matches!(b[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') {
        return Err(port(format!("number in another base: {t}")));
    }
    static DEC: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let dec = DEC.get_or_init(|| regex::Regex::new(r"^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$").expect("dec"));
    if !dec.is_match(t) {
        return Ok(f64::NAN);
    }
    t.parse::<f64>().map_err(|_| port(format!("number text: {t}")))
}

/// `Number(v)`.
fn js_number(v: Option<&Value>) -> CResult<f64> {
    match v {
        None => Ok(f64::NAN),
        Some(Value::Null) => Ok(0.0),
        Some(Value::Bool(b)) => Ok(if *b { 1.0 } else { 0.0 }),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => js_str_to_num(s),
        Some(_) => Err(port("Number() of a list or object")),
    }
}

/// `Math.round`: halves go up (towards +infinity).
fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// A number field TS does arithmetic on; anything else hands back.
fn num_at(v: &Value, k: &str) -> CResult<f64> {
    match v.get(k) {
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        _ => Err(port(format!("{k} is not a number"))),
    }
}

/// A string field TS calls string methods on: absent/null is None, any other type hands back.
fn str_opt<'a>(v: Option<&'a Value>, what: &str) -> CResult<Option<&'a str>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(port(format!("{what} is not a string"))),
    }
}

/// `(Math.round(paise) / 100).toFixed(2)`.
fn rupees(paise: f64) -> CResult<String> {
    if !paise.is_finite() {
        return Err(port("money amount is not a finite number"));
    }
    let r = js_round(paise);
    if r.abs() >= 1e15 {
        return Err(port("money amount too large for toFixed"));
    }
    let i = r as i64;
    if i == 0 {
        return Ok("0.00".into());
    }
    let a = i.unsigned_abs();
    Ok(format!("{}{}.{:02}", if i < 0 { "-" } else { "" }, a / 100, a % 100))
}

/// `String(Math.max(1, Math.round(n)))`.
fn at_least_one(n: f64) -> String {
    js_num(js_round(n).max(1.0))
}

/// `URLSearchParams` serialising (application/x-www-form-urlencoded).
fn form_enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'*' | b'-' | b'.' | b'_') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn query(params: &[(&str, String)]) -> String {
    params.iter().map(|(k, v)| format!("{}={}", form_enc(k), form_enc(v))).collect::<Vec<_>>().join("&")
}

/// `s.slice(0, n)` in UTF-16 units; a cut through a surrogate pair hands back.
fn cut16(s: &str, n: usize) -> CResult<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    if (0xD800..0xDC00).contains(&units[n - 1]) {
        return Err(port("text cut through a surrogate pair"));
    }
    String::from_utf16(&units[..n]).map_err(|_| port("text cut through a surrogate pair"))
}

/// Canonical array-index keys come first in a JS object, in numeric order.
fn index_key(k: &str) -> Option<u64> {
    let b = k.as_bytes();
    if b.is_empty() || b.len() > 10 || !b.iter().all(u8::is_ascii_digit) || (b.len() > 1 && b[0] == b'0') {
        return None;
    }
    k.parse::<u64>().ok().filter(|n| *n < 4_294_967_295)
}

/// `JSON.stringify` of a parsed answer (key order and number text as V8 prints them).
fn js_json(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(f64::NAN);
            out.push_str(&if f.is_finite() { js_num(f) } else { "null".into() });
        }
        Value::String(s) => out.push_str(&serde_json::to_string(s).unwrap_or_default()),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                js_json(x, out);
            }
            out.push(']');
        }
        Value::Object(m) => {
            let mut idx: Vec<(u64, &String, &Value)> = m.iter().filter_map(|(k, x)| index_key(k).map(|n| (n, k, x))).collect();
            idx.sort_by_key(|e| e.0);
            let rest = m.iter().filter(|(k, _)| index_key(k).is_none());
            out.push('{');
            let mut first = true;
            for (k, x) in idx.into_iter().map(|(_, k, x)| (k, x)).chain(rest) {
                if !first {
                    out.push(',');
                }
                first = false;
                out.push_str(&serde_json::to_string(k).unwrap_or_default());
                out.push(':');
                js_json(x, out);
            }
            out.push('}');
        }
    }
}

/// `isYes`: `true`, `1`, `"1"` or `"success"` (any case).
fn is_yes(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(true)) => true,
        Some(Value::Number(n)) => n.as_f64() == Some(1.0),
        Some(Value::String(s)) => s == "1" || s.to_lowercase() == "success",
        _ => false,
    }
}

/// `isValidPincode`: six digits, not starting with 0.
fn valid_pincode(s: &str) -> bool {
    s.len() == 6 && s.bytes().all(|c| c.is_ascii_digit()) && !s.starts_with('0')
}

/// `/^\d+$/`.
fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit())
}

/// `/^\S+@\S+\.\S+$/`.
fn email_ok(s: &str) -> bool {
    if s.chars().any(js_ws) {
        return false;
    }
    let c: Vec<char> = s.chars().collect();
    let Some(at) = c.iter().enumerate().position(|(i, ch)| i >= 1 && *ch == '@') else { return false };
    (at + 2..c.len().saturating_sub(1)).any(|j| c[j] == '.')
}

/// "2026-12-18 14:05:00", India time (`indiaLocalTime(now).replace('T', ' ')`).
fn shipway_date_time(now: DateTime<Utc>) -> String {
    (now + chrono::Duration::minutes(330)).format("%Y-%m-%d %H:%M:%S").to_string()
}

// ---- validateConfig ---------------------------------------------------------------------------

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors = Vec::new();
    if !email_ok(&t("email")) {
        errors.push("a valid Shipway email is required".to_string());
    }
    if t("licenseKey").is_empty() {
        errors.push("License Key is required".into());
    }
    if !digits(&t("warehouseId")) {
        errors.push("pickup warehouse ID must be a number".into());
    }
    if !t("returnWarehouseId").is_empty() && !digits(&t("returnWarehouseId")) {
        errors.push("return warehouse ID must be a number".into());
    }
    if !t("returnReasonId").is_empty() && !digits(&t("returnReasonId")) {
        errors.push("return reason ID must be a number".into());
    }
    if !valid_pincode(&t("originPincode")) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["shipway.com"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let opt = |k: &str| Some(t(k)).filter(|v| !v.is_empty());
    let base = opt("baseUrl").unwrap_or_else(|| BASE_URL.to_string());
    Ok(Box::new(Shipway {
        email: t("email"),
        license_key: t("licenseKey"),
        warehouse_id: t("warehouseId"),
        return_warehouse_id: opt("returnWarehouseId"),
        origin_pincode: t("originPincode"),
        return_reason_id: opt("returnReasonId"),
        base: base.trim_end_matches('/').to_string(),
        own: Mutex::new(None),
    }))
}

// ---- Bodies (mapping.ts) ----------------------------------------------------------------------

/// `courierOrderRef(input, skip)`.
fn order_ref(input: &Value, skip: usize) -> CResult<String> {
    let used: Vec<&str> = match input.get("usedOrderRefs") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect(),
        Some(_) => return Err(port("usedOrderRefs is not a list")),
    };
    let start = match input.get("shipmentNumber") {
        None | Some(Value::Null) => 1.0,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(1.0).floor().max(1.0),
        Some(_) => return Err(port("shipmentNumber is not a number")),
    };
    if !start.is_finite() || start > MAX_SAFE {
        return Err(port("shipmentNumber beyond a safe JS integer"));
    }
    let on = js_string_opt(input.get("orderNumber"));
    let mut left = skip;
    let mut n = start;
    loop {
        let r = if n == 1.0 { on.clone() } else { format!("{on}-{}", js_num(n - 1.0)) };
        if !used.contains(&r.as_str()) {
            if left == 0 {
                return Ok(r);
            }
            left -= 1;
        }
        n += 1.0;
    }
}

/// `addressFields(prefix, a)`, appended to `out`.
fn address_fields(out: &mut Map<String, Value>, prefix: &str, a: Option<&Value>) -> CResult<()> {
    let Some(a) = a.filter(|a| a.is_object()) else { return Err(port(format!("{prefix} address is not an object"))) };
    let Some(name) = str_opt(a.get("name"), "address name")? else { return Err(port("address name missing")) };
    let parts: Vec<&str> = js_trim(name).split(js_ws).filter(|p| !p.is_empty()).collect();
    let first = parts.first().copied().unwrap_or("");
    let last = parts.iter().skip(1).copied().collect::<Vec<_>>().join(" ");
    let Some(phone) = str_opt(a.get("phone"), "address phone")? else { return Err(port("address phone missing")) };
    let ds: Vec<char> = phone.chars().filter(char::is_ascii_digit).collect();
    let phone10: String = ds[ds.len().saturating_sub(10)..].iter().collect();
    let k = |f: &str| format!("{prefix}_{f}");
    if let Some(v) = a.get("line1") {
        out.insert(k("address"), v.clone());
    }
    out.insert(k("address2"), match a.get("line2") {
        None | Some(Value::Null) => json!(""),
        Some(v) => v.clone(),
    });
    if let Some(v) = a.get("city") {
        out.insert(k("city"), v.clone());
    }
    if let Some(v) = a.get("state") {
        out.insert(k("state"), v.clone());
    }
    out.insert(k("country"), if truthy(a.get("country")) { a["country"].clone() } else { json!("IN") });
    out.insert(k("firstname"), json!(first));
    out.insert(k("lastname"), json!(last));
    out.insert(k("phone"), json!(phone10));
    if let Some(v) = a.get("pincode") {
        out.insert(k("zipcode"), v.clone());
    }
    Ok(())
}

/// `boxFields(dims)`, appended to `out`.
fn box_fields(out: &mut Map<String, Value>, dims: Option<&Value>) -> CResult<()> {
    if !truthy(dims) {
        return Ok(());
    }
    let Some(d) = dims.filter(|d| d.is_object()) else { return Err(port("dimensionsCm is not an object")) };
    out.insert("box_length".into(), json!(at_least_one(num_at(d, "length")?)));
    out.insert("box_breadth".into(), json!(at_least_one(num_at(d, "width")?)));
    out.insert("box_height".into(), json!(at_least_one(num_at(d, "height")?)));
    Ok(())
}

/// `String(Math.max(1, Math.round(input.weightGrams || ASSUMED_WEIGHT_GRAMS)))`.
fn order_weight(input: &Value) -> CResult<String> {
    let w = if truthy(input.get("weightGrams")) { num_at(input, "weightGrams")? } else { ASSUMED_WEIGHT_GRAMS };
    Ok(at_least_one(w))
}

/// The `products` list; `reason` set makes it the `Createreturns` shape.
fn products(input: &Value, reason: Option<&str>) -> CResult<Value> {
    let Some(Value::Array(lines)) = input.get("lines") else { return Err(port("lines is not a list")) };
    let mut out = Vec::new();
    for l in lines {
        if !l.is_object() {
            return Err(port("a line is not an object"));
        }
        let Some(title) = str_opt(l.get("title"), "line title")? else { return Err(port("line title missing")) };
        let mut p = Map::new();
        p.insert("product".into(), json!(cut16(title, 250)?));
        p.insert("price".into(), json!(rupees(num_at(l, "unitPricePaise")?)?));
        p.insert("product_code".into(), match l.get("sku") {
            None | Some(Value::Null) => json!(""),
            Some(v) => v.clone(),
        });
        let qty = js_string_opt(l.get("quantity"));
        if reason.is_some() {
            p.insert("amount".into(), json!(qty));
        } else {
            p.insert("product_quantity".into(), json!(qty));
        }
        p.insert("discount".into(), json!("0"));
        if let Some(r) = reason {
            p.insert("return_reason_id".into(), json!(r));
        }
        out.push(Value::Object(p));
    }
    Ok(Value::Array(out))
}

/// `orderBody(input, orderId, warehouses, now)`.
fn order_body(input: &Value, order_id: &str, warehouse_id: &str, return_warehouse_id: &str, now: DateTime<Utc>) -> CResult<Value> {
    let cod = input.get("paymentMode").and_then(Value::as_str) == Some("cod");
    let carrier = match input.get("serviceId") {
        None | Some(Value::Null) => json!(""),
        Some(Value::String(s)) if digits(s) => {
            if s.len() > 15 {
                return Err(port("serviceId too long to be a safe JS number"));
            }
            json!(s.parse::<u64>().map_err(|_| port("serviceId"))?)
        }
        Some(Value::String(_)) => json!(""),
        Some(_) => return Err(port("serviceId is not a string")),
    };
    let mut b = Map::new();
    b.insert("order_id".into(), json!(order_id));
    b.insert("carrier_id".into(), carrier);
    b.insert("warehouse_id".into(), json!(warehouse_id));
    b.insert("return_warehouse_id".into(), json!(return_warehouse_id));
    b.insert("products".into(), products(input, None)?);
    b.insert("discount".into(), json!("0"));
    b.insert("shipping".into(), json!("0"));
    b.insert("order_total".into(), json!(rupees(num_at(input, if cod { "codAmountPaise" } else { "valuePaise" })?)?));
    b.insert("payment_type".into(), json!(if cod { "C" } else { "P" }));
    let to = input.get("to");
    if let Some(e) = to.and_then(|t| t.get("email")).filter(|e| truthy(Some(*e))) {
        b.insert("email".into(), e.clone());
    }
    address_fields(&mut b, "billing", to)?;
    address_fields(&mut b, "shipping", to)?;
    b.insert("order_weight".into(), json!(order_weight(input)?));
    box_fields(&mut b, input.get("dimensionsCm"))?;
    b.insert("order_date".into(), json!(shipway_date_time(now)));
    if let Some(inv) = input.get("invoiceNumber").filter(|v| truthy(Some(*v))) {
        b.insert("invoice_number".into(), inv.clone());
    }
    Ok(Value::Object(b))
}

/// `returnBody(input, returnReasonId, returnWarehouseId, now, paymentType)`.
fn return_body(input: &Value, reason: &str, return_warehouse_id: &str, now: DateTime<Utc>, payment: &str) -> CResult<Value> {
    let mut b = Map::new();
    if let Some(r) = input.get("reference") {
        b.insert("order_id".into(), r.clone());
    }
    b.insert("return_order_status".into(), json!("R"));
    b.insert("return_reason_id".into(), json!(reason));
    b.insert("refund_payment_id".into(), json!(if payment == "C" { "5" } else { "6" }));
    b.insert("transfer_details".into(), json!({}));
    b.insert("return_warehouse_id".into(), json!(return_warehouse_id));
    b.insert("products".into(), products(input, Some(reason))?);
    b.insert("order_total".into(), json!(rupees(num_at(input, "valuePaise")?)?));
    b.insert("payment_type".into(), json!(payment));
    let from = input.get("from");
    address_fields(&mut b, "billing", from)?;
    address_fields(&mut b, "shipping", from)?;
    b.insert("order_weight".into(), json!(order_weight(input)?));
    box_fields(&mut b, input.get("dimensionsCm"))?;
    b.insert("order_date".into(), json!(shipway_date_time(now)));
    Ok(Value::Object(b))
}

/// `awbWords`: Shipway's words in an `awb_response` that gave no AWB.
fn awb_words(r: Option<&Value>) -> String {
    match r {
        Some(Value::String(s)) => js_trim(s).to_string(),
        Some(Value::Array(a)) => a.iter().map(|x| awb_words(Some(x))).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("; "),
        Some(Value::Object(o)) => {
            for key in ["message", "msg", "error_message", "errors", "error", "reason"] {
                match o.get(key) {
                    Some(Value::String(s)) => {
                        let t = js_trim(s);
                        if !t.is_empty() && !matches!(t.to_ascii_lowercase().as_str(), "0" | "1" | "true" | "false") {
                            return t.to_string();
                        }
                    }
                    v @ Some(Value::Array(_) | Value::Object(_)) => {
                        let inner = awb_words(v);
                        if !inner.is_empty() {
                            return inner;
                        }
                    }
                    _ => {}
                }
            }
            String::new()
        }
        _ => String::new(),
    }
}

// ---- Rates (rate-card.ts) ---------------------------------------------------------------------

/// `retryableRateError`.
fn retryable(e: &CourierErr) -> bool {
    match e {
        CourierErr::Courier { kind: Kind::Rejected | Kind::BadResponse, .. } => true,
        CourierErr::Courier { kind: Kind::Unavailable, status: Some(s), .. } => *s < 500,
        _ => false,
    }
}

/// `paiseOf`.
fn paise_of(v: Option<&Value>) -> CResult<Option<f64>> {
    let n = js_number(v)?;
    Ok(n.is_finite().then(|| js_round(n * 100.0)))
}

/// `courierName`: "Shipway Bluedart Express (0.5kg)" → "Bluedart Express (0.5kg)".
fn courier_name(raw: Option<&str>) -> String {
    let s = raw.unwrap_or("");
    let mut rest = s;
    if s.len() >= 7 && s.is_char_boundary(7) && s[..7].eq_ignore_ascii_case("shipway") {
        let after = &s[7..];
        let stripped = after.trim_start_matches(js_ws);
        if stripped.len() < after.len() {
            rest = stripped;
        }
    }
    let t = js_trim(rest);
    if t.is_empty() {
        "Shipway courier".into()
    } else {
        t.to_string()
    }
}

/// GST Shipway adds on top of its rate card (`SHIPWAY_GST_PERCENT`).
const SHIPWAY_GST_PERCENT: f64 = 18.0;

/// `rateOptions(rows, cod)`: 18% GST on the delivery charge and COD fee is its own line.
fn rate_options(rows: &[Value], cod: bool) -> CResult<Vec<Value>> {
    let mut out = Vec::new();
    for r in rows {
        if r.is_null() {
            return Err(port("a rate card row is null"));
        }
        let freight = paise_of(r.get("delivery_charge"))?;
        let id = r.get("carrier_id").map(js_string).unwrap_or_default();
        let Some(freight) = freight.filter(|f| !id.is_empty() && *f > 0.0) else { continue };
        let cod_fee = if cod { paise_of(r.get("cod_charges"))?.unwrap_or(0.0).max(0.0) } else { 0.0 };
        let name = courier_name(str_opt(r.get("courier_name"), "courier_name")?);
        let weight = js_number(r.get("charged_weight"))?;
        let gst = js_round(((freight + cod_fee) * SHIPWAY_GST_PERCENT) / 100.0);
        let mut charges = vec![json!({ "kind": "freight", "pricePaise": num_v(freight) })];
        if cod_fee > 0.0 {
            charges.push(json!({ "kind": "cod", "pricePaise": num_v(cod_fee) }));
        }
        charges.push(json!({ "kind": "gst", "pricePaise": num_v(gst) }));
        let mut o = Map::new();
        o.insert("serviceId".into(), json!(id));
        o.insert("serviceLabel".into(), json!(name));
        o.insert("carrier".into(), json!(name));
        o.insert("pricePaise".into(), num_v(freight + cod_fee + gst));
        o.insert("minTransitDays".into(), Value::Null);
        o.insert("maxTransitDays".into(), Value::Null);
        o.insert("codAvailable".into(), if cod { json!(true) } else { Value::Null });
        o.insert("charges".into(), Value::Array(charges));
        o.insert("chargeableWeightGrams".into(), if weight.is_finite() && weight > 0.0 { num_v(weight * 1000.0) } else { Value::Null });
        out.push(Value::Object(o));
    }
    Ok(out)
}

/// `readOwnAccounts`.
fn read_own_accounts(data: &Value) -> CResult<Vec<Value>> {
    if data.is_null() {
        return Err(port("getcarrier answered null"));
    }
    let Some(Value::Array(rows)) = data.get("message") else { return Ok(vec![]) };
    let mut out = Vec::new();
    for r in rows {
        if r.is_null() {
            return Err(port("a getcarrier row is null"));
        }
        let service_id = r.get("id").map(js_string).unwrap_or_default();
        if service_id.is_empty() || r.get("aggregator_carrier") != Some(&Value::Bool(false)) {
            continue;
        }
        let courier = str_opt(r.get("name"), "carrier name")?.map(js_trim).filter(|s| !s.is_empty()).unwrap_or("Courier").to_string();
        let title = str_opt(r.get("carrier_title"), "carrier_title")?.map(js_trim).filter(|s| !s.is_empty()).map(str::to_string).unwrap_or_else(|| courier.clone());
        out.push(json!({ "serviceId": service_id, "title": title, "courierName": courier }));
    }
    Ok(out)
}

// ---- Tracking (mapping.ts) --------------------------------------------------------------------

/// `knownShipwayStatus`.
fn known_status(code: &str) -> Option<&'static str> {
    let c = js_trim(code).to_uppercase();
    let c = c.as_str();
    if c == "DEL" || c == "RDEL" {
        return Some("delivered");
    }
    if c == "OFD" || c == "OOD" {
        return Some("out_for_delivery");
    }
    if c == "RTO" || c == "RTD" || c.starts_with("RTO") {
        return Some("rto");
    }
    if c == "CAN" || c == "RCAN" {
        return Some("cancelled");
    }
    if c == "RPKP" || c == "PKP" {
        return Some("picked_up");
    }
    if ["SCH", "NFI", "NFIDS", "PKF", "PCAN", "RSCH", "ROOP", "RPSH", "RSMD", "RPF"].contains(&c) {
        return Some("created");
    }
    if c == "INT" || c == "UND" {
        return Some("in_transit");
    }
    None
}

/// `\brto\b` (JS `\b` is ASCII).
fn has_rto_word(s: &str) -> bool {
    let b = s.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let mut from = 0;
    while let Some(i) = s[from..].find("rto") {
        let at = from + i;
        let before = at == 0 || !word(b[at - 1]);
        let after = at + 3 >= b.len() || !word(b[at + 3]);
        if before && after {
            return true;
        }
        from = at + 1;
    }
    false
}

/// `scanStatus(text, fallback)`.
fn scan_status(text: Option<&str>, fallback: &'static str) -> &'static str {
    let s = text.unwrap_or("").to_lowercase();
    let any = |words: &[&str]| words.iter().any(|w| s.contains(w));
    if any(&["undelivered", "not delivered", "attempt"]) {
        return "in_transit";
    }
    let back = ["return to ", "returned to "].iter().any(|r| ["origin", "shipper", "seller"].iter().any(|t| s.contains(&format!("{r}{t}"))));
    if has_rto_word(&s) || back {
        return "rto";
    }
    if any(&["out for delivery"]) {
        return "out_for_delivery";
    }
    if any(&["delivered"]) {
        return "delivered";
    }
    if any(&["picked up", "pickup done", "shipment picked"]) {
        return "picked_up";
    }
    if any(&["cancel"]) {
        return "cancelled";
    }
    if any(&["booked", "manifest", "pickup scheduled", "pending"]) {
        return "created";
    }
    if fallback == "created" {
        "created"
    } else {
        "in_transit"
    }
}

/// `readTracking(row)`: the row as our Tracking, or None when Shipway has no record.
fn read_tracking(row: &Value) -> CResult<Option<Value>> {
    if row.is_null() {
        return Err(port("a tracking row is null"));
    }
    let details = row.get("tracking_details");
    let waybill = match row.get("awb") {
        None | Some(Value::Null) => String::new(),
        Some(v) => js_string(v),
    };
    if !truthy(details) || truthy(row.get("error")) || waybill.is_empty() {
        return Ok(None);
    }
    let Some(d) = details else { return Ok(None) };
    let known = known_status(str_opt(d.get("shipment_status"), "shipment_status")?.unwrap_or(""));
    let status = known.unwrap_or("in_transit");
    let history: &[Value] = match d.get("tracking_history") {
        None | Some(Value::Null) => &[],
        Some(Value::Array(a)) => a,
        Some(_) => return Err(port("tracking_history is not a list")),
    };
    let mut events: Vec<(String, &'static str, Value)> = Vec::new();
    for h in history {
        if h.is_null() {
            return Err(port("a tracking_history entry is null"));
        }
        let at = match h.get("timestamp") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => courier_time_to_iso(Some(s.as_str()))?,
            Some(_) => return Err(port("timestamp is not a string")),
        };
        let Some(at) = at else { continue };
        let st = str_opt(h.get("status"), "scan status")?;
        let remarks = str_opt(h.get("remarks"), "scan remarks")?;
        let description = [st, remarks].into_iter().flatten().filter(|p| !js_trim(p).is_empty()).collect::<Vec<_>>().join(" - ");
        let ev_status = scan_status(st, status);
        let mut ev = Map::new();
        ev.insert("at".into(), json!(at));
        ev.insert("status".into(), json!(ev_status));
        ev.insert("description".into(), json!(if description.is_empty() { "Scan".to_string() } else { description }));
        if let Some(l) = str_opt(h.get("location"), "scan location")?.map(js_trim).filter(|l| !l.is_empty()) {
            ev.insert("location".into(), json!(l));
        }
        events.push((at, ev_status, Value::Object(ev)));
    }
    events.sort_by(|a, b| a.0.cmp(&b.0));
    let latest = match known {
        Some(k) => k,
        None => events.last().map(|e| e.1).unwrap_or(status),
    };
    let mut out = Map::new();
    out.insert("waybill".into(), json!(waybill));
    out.insert("status".into(), json!(latest));
    out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.2).collect()));
    if let Some(u) = d.get("track_url").filter(|u| truthy(Some(*u))) {
        out.insert("trackingUrl".into(), u.clone());
    }
    Ok(Some(Value::Object(out)))
}

/// `trackedParcel(row)`: (orderId, carrierId), each a truthy value or None.
fn tracked_parcel(row: &Value) -> CResult<Option<(Option<Value>, Option<Value>)>> {
    let d = match row.get("tracking_details").and_then(|t| t.get("shipment_details")) {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Array(a)) => a.first(),
        Some(Value::Object(_)) => return Err(port("shipment_details is an object")),
        // A string's first character or a number's missing index: no order id or carrier.
        Some(Value::String(s)) if !s.is_empty() => return Ok(Some((None, None))),
        Some(_) => return Ok(None),
    };
    let Some(d) = d.filter(|d| truthy(Some(*d))) else { return Ok(None) };
    let pick = |k: &str| d.get(k).filter(|v| truthy(Some(*v))).cloned();
    Ok(Some((pick("order_id"), pick("courier_id"))))
}

// ---- The provider -----------------------------------------------------------------------------

impl Shipway {
    fn return_wh(&self) -> &str {
        self.return_warehouse_id.as_deref().unwrap_or(&self.warehouse_id)
    }

    fn req(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        let token = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", self.email, self.license_key));
        request(method, &format!("{}{path}", self.base)).header("Authorization", format!("Basic {token}")).header("Accept", "application/json")
    }

    async fn get(&self, path: &str) -> CResult<Value> {
        let r = courier_fetch(ID, self.req(Method::GET, path), TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    async fn post(&self, path: &str, body: &Value) -> CResult<Value> {
        let b = self.req(Method::POST, path).header("Content-Type", "application/json").body(serde_json::to_string(body).unwrap_or_default());
        let r = courier_fetch(ID, b, TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    /// `ShipwayRateCard.askAt`: (ok, rows).
    async fn ask_at(&self, base: &[(&str, String)], kg: f64) -> CResult<(bool, Vec<Value>)> {
        let mut params = base.to_vec();
        params.push(("weight", js_num(kg)));
        let data = self.get(&format!("/getshipwaycarrierrates?{}", query(&params))).await?;
        if data.is_null() {
            return Err(port("rate card answered null"));
        }
        let rows = match data.get("rate_card") {
            Some(Value::Array(a)) => a.clone(),
            _ => vec![],
        };
        let refused = match data.get("success") {
            Some(Value::Bool(false)) => true,
            None => false,
            Some(Value::Array(_) | Value::Object(_)) => return Err(port("rate card success is a list or object")),
            Some(v) => {
                let s = js_string(v).to_ascii_lowercase();
                s.starts_with("false") || s.starts_with("error") || s.starts_with("fail")
            }
        };
        Ok((!rows.is_empty() && !refused, if refused { vec![] } else { rows }))
    }

    /// `ShipwayRateCard.ask`: decimal kilograms first, whole kilograms once when that fails.
    async fn rate_rows(&self, q: &Value) -> CResult<Vec<Value>> {
        let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
        let mut params: Vec<(&str, String)> = vec![
            ("fromPincode", js_string_opt(q.get("originPincode"))),
            ("toPincode", js_string_opt(q.get("destinationPincode"))),
            ("paymentType", (if cod { "cod" } else { "prepaid" }).to_string()),
            ("shipment_type", "1".to_string()),
        ];
        if truthy(q.get("dimensionsCm")) {
            let Some(d) = q.get("dimensionsCm").filter(|d| d.is_object()) else { return Err(port("dimensionsCm is not an object")) };
            params.push(("length", at_least_one(num_at(d, "length")?)));
            params.push(("breadth", at_least_one(num_at(d, "width")?)));
            params.push(("height", at_least_one(num_at(d, "height")?)));
        }
        if cod {
            params.push(("cummulativePrice", js_num(js_round(num_at(q, "declaredValuePaise")? / 100.0))));
        }
        let kg = num_at(q, "weightGrams")?.max(1.0) / 1000.0;
        let whole = kg.ceil().max(1.0);
        let first = match self.ask_at(&params, kg).await {
            Ok(a) => a,
            Err(e) => {
                if !retryable(&e) || whole == kg {
                    return Err(e);
                }
                (false, vec![])
            }
        };
        if first.0 || whole == kg {
            return Ok(first.1);
        }
        Ok(self.ask_at(&params, whole).await?.1)
    }

    async fn options(&self, q: &Value) -> CResult<Vec<Value>> {
        let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
        rate_options(&self.rate_rows(q).await?, cod)
    }

    /// `trackingRows` / the `tracking` ask of `trackMany`: the answer's rows.
    async fn tracking_rows(&self, waybills: &[String], history: &str) -> CResult<Vec<Value>> {
        let qs = query(&[("awb_numbers", waybills.join(",")), ("tracking_history", history.to_string())]);
        Ok(match self.get(&format!("/tracking?{qs}")).await? {
            Value::Array(a) => a,
            other => vec![other],
        })
    }

    async fn track_many_inner(&self, waybills: &[String]) -> CResult<Vec<(String, Option<Value>)>> {
        let mut out: Vec<(String, Option<Value>)> = Vec::new();
        for w in waybills {
            if !out.iter().any(|(x, _)| x == w) {
                out.push((w.clone(), None));
            }
        }
        if waybills.is_empty() {
            return Ok(out);
        }
        for row in self.tracking_rows(waybills, "1").await? {
            let Some(t) = read_tracking(&row)? else { continue };
            let wb = t.get("waybill").and_then(Value::as_str).unwrap_or("").to_string();
            if let Some(slot) = out.iter_mut().find(|(w, _)| *w == wb) {
                slot.1 = Some(t);
            }
        }
        Ok(out)
    }

    /// `orderPaymentType`: 'C' or 'P' from GET Orders' `payment_method`.
    async fn order_payment_type(&self, order_id: &str) -> CResult<&'static str> {
        let data = self.get(&format!("/getorders?orderid={}", enc(order_id))).await?;
        let method = match data.get("message") {
            Some(Value::Array(a)) => match a.first().and_then(|m| m.get("payment_method")) {
                None | Some(Value::Null) => String::new(),
                Some(Value::Array(_)) => return Err(port("payment_method is a list")),
                Some(v) => js_string(v),
            },
            _ => String::new(),
        };
        let l = method.to_ascii_lowercase();
        Ok(if l.contains("cod") || l.contains("cash") { "C" } else { "P" })
    }

    /// `orderPaymentType(..).catch(() => 'P')`: only a branch api-rs lacks still hands back.
    async fn payment_or_prepaid(&self, order_id: &str) -> CResult<&'static str> {
        match self.order_payment_type(order_id).await {
            Ok(p) => Ok(p),
            Err(CourierErr::Port(w)) => Err(CourierErr::Port(w)),
            Err(_) => Ok("P"),
        }
    }

    /// `returnReasonId`: the configured one, else Shipway's "Others", else its first.
    async fn return_reason(&self) -> CResult<String> {
        if let Some(r) = &self.return_reason_id {
            return Ok(r.clone());
        }
        let data = self.get("/Getreturnreasons").await?;
        if data.is_null() {
            return Err(port("Getreturnreasons answered null"));
        }
        let list: &[Value] = match data.get("message") {
            Some(Value::Array(a)) => a,
            _ => &[],
        };
        let mut pick = None;
        for r in list {
            if r.is_null() {
                return Err(port("a return reason is null"));
            }
            let reason = match r.get("reason") {
                None | Some(Value::Null) => String::new(),
                Some(v) => js_string(v),
            };
            if reason.to_ascii_lowercase().contains("other") {
                pick = Some(r);
                break;
            }
        }
        let pick = pick.or_else(|| list.first());
        match pick.and_then(|p| p.get("id")).filter(|id| truthy(Some(*id))) {
            Some(id) => Ok(js_string(id)),
            None => Err(rejected("Shipway has no return reasons set up. Add one in the Shipway panel, then try again.".into(), None)),
        }
    }
}

impl Courier for Shipway {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "trackBatchSize" => Some(json!(TRACK_BATCH)),
            "quoteIsCharge" => Some(json!(false)),
            "pickupPerParcel" => Some(json!(true)),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions" | "ownAccounts" | "openConnections" | "trackMany" | "schedulePickup" | "createReturnPickup" | "parseWebhook" | "listPickupLocations")
    }
    /// `listPickupLocations` (`/getwarehouses`): the warehouses by id, for the Connect page.
    fn list_pickup_locations(&self) -> Fut<'_, Vec<Value>> {
        Box::pin(async move {
            let data = self.get("/getwarehouses").await?;
            if data.is_null() {
                return Err(CourierErr::Plain("Cannot read properties of null (reading 'message')".into()));
            }
            let rows: Vec<Value> = match data.get("message") {
                Some(Value::Object(m)) => m.values().cloned().collect(),
                Some(Value::Array(a)) => a.clone(),
                _ => vec![],
            };
            let mut out = Vec::new();
            for w in &rows {
                if w.is_null() {
                    return Err(CourierErr::Plain("Cannot read properties of null (reading 'warehouse_id')".into()));
                }
                if !super::courier_js::truthy(w.get("warehouse_id")) {
                    continue;
                }
                let name = match &w["warehouse_id"] {
                    Value::String(s) => s.clone(),
                    Value::Number(n) => super::courier_js::js_num_str(n.as_f64().unwrap_or(0.0))?,
                    Value::Bool(b) => b.to_string(),
                    _ => return Err(port("warehouse_id is an object (String() of it)")),
                };
                let mut parts = Vec::new();
                for k in ["title", "city"] {
                    let v = w.get(k);
                    if super::courier_js::truthy(v) {
                        parts.push(match v {
                            Some(Value::String(s)) => s.clone(),
                            Some(Value::Number(n)) => super::courier_js::js_num_str(n.as_f64().unwrap_or(0.0))?,
                            Some(Value::Bool(b)) => b.to_string(),
                            _ => return Err(port("warehouse title/city is an object (String() of it)")),
                        });
                    }
                }
                let mut o = Map::new();
                o.insert("name".into(), Value::String(name));
                if !parts.is_empty() {
                    o.insert("city".into(), Value::String(parts.join(", ")));
                }
                if super::courier_js::truthy(w.get("pincode")) {
                    o.insert("pincode".into(), w["pincode"].clone());
                }
                out.push(Value::Object(o));
            }
            Ok(out)
        })
    }

    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(self.options(q))
    }

    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let options = self.options(q).await?;
            let cheapest = options.iter().filter_map(|o| o.get("pricePaise").and_then(Value::as_f64)).fold(f64::INFINITY, f64::min);
            if options.is_empty() {
                return Ok(None);
            }
            Ok(Some(json!({ "pricePaise": num_v(cheapest), "minTransitDays": null, "maxTransitDays": null })))
        })
    }

    fn own_accounts(&self) -> Fut<'_, Vec<Value>> {
        Box::pin(async move {
            let cached: Option<Vec<Value>> = self.own.lock().ok().and_then(|g| g.clone());
            if let Some(v) = cached {
                return Ok(v);
            }
            let data = self.get("/getcarrier").await?;
            let accounts = read_own_accounts(&data)?;
            if let Ok(mut g) = self.own.lock() {
                *g = Some(accounts.clone());
            }
            Ok(accounts)
        })
    }

    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let pin = enc(&js_string_opt(q.get("destinationPincode")));
            let data = self.get(&format!("/pincodeserviceable?pincode={pin}")).await?;
            if data.is_null() {
                return Err(port("pincodeserviceable answered null"));
            }
            let rows: &[Value] = match data.get("message") {
                Some(Value::Array(a)) => a,
                _ => &[],
            };
            let (mut has_c, mut has_p) = (false, false);
            for r in rows {
                if r.is_null() {
                    return Err(port("a pincodeserviceable row is null"));
                }
                match r.get("payment_type") {
                    Some(Value::String(s)) => {
                        let u = s.to_uppercase();
                        has_c |= u == "C";
                        has_p |= u == "P";
                    }
                    Some(Value::Array(_) | Value::Object(_)) => return Err(port("payment_type is a list or object")),
                    _ => {}
                }
            }
            let serviceable = !rows.is_empty();
            Ok(json!({
                "provider": ID,
                "serviceable": serviceable,
                "codAvailable": has_c,
                "prepaidAvailable": has_p || (serviceable && !has_c),
                "minTransitDays": null,
                "maxTransitDays": null,
                "reason": if serviceable { Value::Null } else { json!("No Shipway carrier serves this PIN code.") },
            }))
        })
    }

    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let now = Utc::now();
            for skip in 0..ORDER_ID_TRIES {
                let order_id = order_ref(input, skip)?;
                let body = order_body(input, &order_id, &self.warehouse_id, self.return_wh(), now)?;
                let data = self.post("/v2orders", &body).await?;
                if data.is_null() {
                    return Err(port("v2orders answered null"));
                }
                let ar = data.get("awb_response");
                if let Some(awb) = ar.and_then(|a| a.get("AWB")) {
                    let awb = js_string(awb);
                    let awb = js_trim(&awb);
                    if !awb.is_empty() {
                        let mut out = Map::new();
                        out.insert("waybill".into(), json!(awb));
                        out.insert("providerRef".into(), json!(order_id));
                        if let Some(label) = str_opt(ar.and_then(|a| a.get("shipping_url")), "shipping_url")? {
                            if label.starts_with("https://") {
                                out.insert("labelUrl".into(), json!(label));
                            }
                        }
                        if let Some(c) = ar.and_then(|a| a.get("carrier_id")) {
                            let c = js_string(c);
                            if !c.is_empty() {
                                out.insert("bookedService".into(), json!({ "id": c }));
                            }
                        }
                        if skip > 0 {
                            out.insert("bookingNote".into(), json!(format!("Booked as {order_id} on Shipway (an earlier order id was taken).")));
                        }
                        return Ok(Value::Object(out));
                    }
                }
                let message = data.get("message");
                let msg_text = match message {
                    None | Some(Value::Null) => String::new(),
                    Some(v) => js_string(v),
                };
                let yes = is_yes(data.get("success"));
                let words = awb_words(ar);
                let said = if !words.is_empty() {
                    words
                } else if yes {
                    NO_AWB_ATTEMPT.to_string()
                } else if truthy(message) {
                    msg_text.clone()
                } else {
                    "no detail returned".to_string()
                };
                let lower = msg_text.to_ascii_lowercase();
                if !yes && (lower.contains("already") || lower.contains("duplicate")) {
                    continue;
                }
                if yes && lower.contains("updated") {
                    continue;
                }
                if yes {
                    let mut whole = String::new();
                    js_json(&data, &mut whole);
                    let answer = cut16(&whole, 400)?;
                    return Err(rejected(
                        format!("Shipway did not book the parcel: {said} The order is in Shipway as {order_id}. Shipway answered: {answer}"),
                        Some(said),
                    ));
                }
                return Err(rejected(format!("Shipway did not book the parcel: {said}"), Some(said)));
            }
            Err(rejected("Shipway already holds every order id tried for this order. Cancel the old one in Shipway, then book again.".into(), None))
        })
    }

    fn track_many<'a>(&'a self, waybills: &'a [String]) -> Fut<'a, Vec<(String, Option<Value>)>> {
        Box::pin(self.track_many_inner(waybills))
    }

    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            let all = self.track_many_inner(&[waybill.to_string()]).await?;
            all.into_iter()
                .find(|(w, _)| w == waybill)
                .and_then(|(_, t)| t)
                .ok_or_else(|| CourierErr::courier(Kind::BadResponse, ID, "Shipway has no record of this AWB."))
        })
    }

    fn cancel<'a>(&'a self, waybill: &'a str, cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move {
            let ref_wb = cref.and_then(|r| r.get("waybill"));
            let awb = if truthy(ref_wb) {
                match ref_wb {
                    Some(Value::String(s)) => s.clone(),
                    _ => return Err(port("cancel ref waybill is not a string")),
                }
            } else {
                waybill.to_string()
            };
            // Read before the cancel is sent: TS would throw on it only after cancelling.
            let order_id = str_opt(cref.and_then(|r| r.get("providerRef")), "cancel ref providerRef")?.map(|s| js_trim(s).to_string());
            let data = self.post("/Cancel/", &json!({ "awb_number": [awb] })).await?;
            if data.is_null() {
                return Err(port("Cancel answered null"));
            }
            let done: Vec<String> = match data.get("shipment_success_tracking_numbers") {
                None | Some(Value::Null) => vec![String::new()],
                Some(Value::String(s)) => s.split(',').map(|x| js_trim(x).to_string()).collect(),
                Some(_) => return Err(port("shipment_success_tracking_numbers is not a string")),
            };
            let message = data.get("message").filter(|m| truthy(Some(*m))).map(js_string);
            if data.get("success") != Some(&Value::Bool(true)) || data.get("error") == Some(&Value::Bool(true)) || !done.contains(&awb) {
                let why = message.clone().unwrap_or_else(|| "no detail returned".into());
                return Err(rejected(format!("Shipway did not cancel AWB {awb}: {why}"), message));
            }
            if let Some(o) = order_id.filter(|o| !o.is_empty() && *o != awb) {
                let _ = self.post("/Cancelorders/", &json!({ "order_ids": [o] })).await;
            }
            Ok(())
        })
    }

    fn schedule_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let asked: &[Value] = match input.get("parcels") {
                None | Some(Value::Null) => &[],
                Some(Value::Array(a)) => a,
                Some(_) => return Err(port("parcels is not a list")),
            };
            if asked.is_empty() {
                return Err(rejected("Pick the Shipway parcels to collect.".into(), None));
            }
            let mut waybills = Vec::new();
            for p in asked {
                match p.get("waybill") {
                    Some(Value::String(s)) => waybills.push(s.clone()),
                    _ => return Err(port("a parcel waybill is not a string")),
                }
                str_opt(p.get("providerRef"), "parcel providerRef")?;
            }
            let rows = self.tracking_rows(&waybills, "0").await?;
            let mut by_awb: Vec<(String, Option<(Option<Value>, Option<Value>)>)> = Vec::new();
            for r in &rows {
                if r.is_null() {
                    return Err(port("a tracking row is null"));
                }
                let key = match r.get("awb") {
                    None | Some(Value::Null) => String::new(),
                    Some(v) => js_string(v),
                };
                let t = tracked_parcel(r)?;
                match by_awb.iter_mut().find(|(k, _)| *k == key) {
                    Some(slot) => slot.1 = t,
                    None => by_awb.push((key, t)),
                }
            }
            let mut parcels: Vec<(Value, Value)> = Vec::new();
            let mut missing: Vec<String> = Vec::new();
            for (p, w) in asked.iter().zip(&waybills) {
                let t = by_awb.iter().find(|(k, _)| k == w).and_then(|(_, t)| t.clone());
                let own = str_opt(p.get("providerRef"), "parcel providerRef")?.map(js_trim).filter(|s| !s.is_empty()).map(|s| json!(s));
                let order_id = own.or_else(|| t.as_ref().and_then(|t| t.0.clone()));
                let carrier = t.and_then(|t| t.1);
                match (order_id, carrier) {
                    (Some(o), Some(c)) => parcels.push((o, c)),
                    _ => missing.push(w.clone()),
                }
            }
            if parcels.is_empty() {
                return Err(rejected(format!("Shipway did not find these AWBs: {}.", missing.join(", ")), None));
            }
            let order_ids: Vec<Value> = parcels.iter().map(|p| p.0.clone()).collect();
            let _ = self.post("/Createmanifest/", &json!({ "order_ids": order_ids })).await;

            let mut groups: Vec<(String, Value, &'static str, Vec<Value>)> = Vec::new();
            for (order_id, carrier) in &parcels {
                let payment = self.payment_or_prepaid(&js_string(order_id)).await?;
                let key = format!("{}:{payment}", js_string(carrier));
                match groups.iter_mut().find(|g| g.0 == key) {
                    Some(g) => g.3.push(order_id.clone()),
                    None => groups.push((key, carrier.clone(), payment, vec![order_id.clone()])),
                }
            }

            let mut ids: Vec<String> = Vec::new();
            let mut refused: Vec<String> = Vec::new();
            let mut auto = false;
            for (_, carrier, payment, order_ids) in &groups {
                let mut b = Map::new();
                if let Some(d) = input.get("date") {
                    b.insert("pickup_date".into(), d.clone());
                }
                if let Some(t) = input.get("timeFrom") {
                    b.insert("pickup_time".into(), t.clone());
                }
                b.insert("office_close_time".into(), match input.get("timeTo") {
                    None | Some(Value::Null) => json!("18:00"),
                    Some(v) => v.clone(),
                });
                b.insert("package_count".into(), json!(order_ids.len().to_string()));
                b.insert("carrier_id".into(), carrier.clone());
                b.insert("warehouse_id".into(), json!(self.warehouse_id));
                b.insert("return_warehouse_id".into(), json!(self.return_wh()));
                b.insert("payment_type".into(), json!(payment));
                b.insert("order_ids".into(), Value::Array(order_ids.clone()));
                let data = self.post("/createpickup/", &Value::Object(b)).await?;
                if data.is_null() {
                    return Err(port("createpickup answered null"));
                }
                let err = data.get("error");
                if is_yes(err) || err == Some(&Value::Bool(true)) || data.get("success") == Some(&Value::Bool(false)) {
                    let message = match data.get("message") {
                        None | Some(Value::Null) => None,
                        Some(v) => Some(js_string(v)),
                    };
                    let lower = message.as_deref().unwrap_or("").to_ascii_lowercase();
                    if lower.contains("didn't create pickup") || lower.contains("didnt create pickup") || lower.contains("contact administrator") {
                        auto = true;
                        continue;
                    }
                    refused.push(if truthy(data.get("message")) { message.unwrap_or_default() } else { "no detail returned".into() });
                    continue;
                }
                if let Some(id) = data.get("pickup_id") {
                    let id = js_string(id);
                    if !id.is_empty() {
                        ids.push(id);
                    }
                }
            }
            if !refused.is_empty() && refused.len() == groups.len() {
                let all = refused.join(" | ");
                return Err(rejected(format!("Shipway did not book the pickup: {all}"), Some(all)));
            }
            let id = if !ids.is_empty() {
                ids.join(", ")
            } else if auto {
                AUTO_PICKUP_ID.to_string()
            } else {
                format!("shipway-{}", js_string_opt(input.get("date")))
            };
            Ok(json!({ "providerPickupId": id }))
        })
    }

    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let reason = self.return_reason().await?;
            let now = Utc::now();
            let payment = self.payment_or_prepaid(&js_string_opt(input.get("orderNumber"))).await?;
            let body = return_body(input, &reason, self.return_wh(), now, payment)?;
            let data = self.post("/Createreturns", &body).await?;
            if data.is_null() {
                return Err(port("Createreturns answered null"));
            }
            let ar = data.get("awb_response");
            let cr = data.get("create_return_response");
            let rma = cr.and_then(|c| c.get("rma_no")).filter(|r| truthy(Some(*r)));
            if let Some(awb) = ar.and_then(|a| a.get("AWB")) {
                let awb = js_string(awb);
                let awb = js_trim(&awb);
                if !awb.is_empty() {
                    let provider_ref = rma.cloned().or_else(|| input.get("reference").cloned());
                    let mut out = Map::new();
                    out.insert("waybill".into(), json!(awb));
                    if let Some(r) = provider_ref {
                        out.insert("providerRef".into(), r);
                    }
                    return Ok(Value::Object(out));
                }
            }
            let said = [ar.and_then(|a| a.get("message")), cr.and_then(|c| c.get("message")), data.get("message")]
                .into_iter()
                .find(|m| truthy(*m))
                .flatten()
                .map(js_string)
                .unwrap_or_else(|| "no detail returned".into());
            let message = match rma {
                Some(r) => format!(
                    "Shipway created return {} but gave no AWB ({said}). Turn on reverse auto-assignment in Shipway, or assign a courier there.",
                    js_string(r)
                ),
                None => format!("Shipway did not create the return: {said}"),
            };
            Err(rejected(message, Some(said)))
        })
    }

    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move {
            match self.get(&format!("/pincodeserviceable?pincode={}", self.origin_pincode)).await {
                Ok(_) => Ok(json!({ "ok": true, "message": "Connected to Shipway." })),
                Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                    "ok": false,
                    "message": "Shipway rejected the email or License Key. Copy the key again from Shipway > Profile > Manage profile.",
                })),
                Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
                Err(CourierErr::Port(w)) => Err(CourierErr::Port(w)),
            }
        })
    }
}
