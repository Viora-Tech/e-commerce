//! Shadowfax (packages/shipping-shadowfax): `validateConfig`, `checkServiceability` (the
//! serviceable-PIN list), `createShipment` (booking, then the best-effort label link),
//! `createReturnPickup`, `track` (forward and reverse endpoints, the AWB's shape picks the first),
//! `cancel` (forward / reverse cancel, the other on a 404), `ndrAction` and `verifyCredentials`.
//! Auth is a static key (`Authorization: Token <key>`), no login.
//!
//! Not ported: `parseWebhook` (not on the trait). Shadowfax has no rates, label download,
//! `trackMany` or pickup call in TS either.
//!
//! TS wraps `fetch` (`readableErrors`) so a 304, 400 or 404 reaches the adapter as a 200 with the
//! original status beside it (304's body read as `{}`); `courierFetch` here would refuse those,
//! so this adapter sends through its own copy of `courierFetch` that lets them through
//! ([`fetch`]). Every other status maps exactly as `courierFetch` does (its refusal reading is
//! copied from courier_core, which keeps it private).
//!
//! Every value TS coerces (`String(x)`, `Number(x)`, `Math.round`, truthiness, `JSON.stringify`)
//! is mirrored with courier_js; where TS would throw a TypeError, parse a date api-rs does not,
//! or print a number differently, the call hands back (`Port`) instead of guessing.

use super::courier_core::{courier_json, enc, mark_sent, request, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS};
use super::courier_core::{form_query, js_json, js_max, js_num_value, js_number, js_oprop, js_or, js_prop, js_put, js_round, js_slice16, js_string, js_trim, js_ws, nullish, truthy, valid_pincode};
use super::courier_delhivery::base_url_problem;
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

const ID: &str = "shadowfax";
const LABEL: &str = "Shadowfax";
/// `SHADOWFAX_BASE_URL`.
const BASE_URL: &str = "https://dale.shadowfax.in/api";
/// `SHADOWFAX_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "create_shipment", "label", "tracking", "webhook", "cancel", "ndr", "reverse_pickup"];
/// `READABLE`.
const READABLE: [u16; 3] = [304, 400, 404];
const EPOCH_ISO: &str = "1970-01-01T00:00:00.000Z";
const FORWARD_CANCEL: &str = "/v3/clients/orders/cancel/";
const REVERSE_CANCEL: &str = "/v2/clients/requests/mark_cancel";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[("apiToken", true), ("originPincode", false), ("sellerGstin", false), ("baseUrl", false), ("webhookSecret", true)],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct Shadowfax {
    api_token: String,
    origin_pincode: String,
    /// `config.sellerGstin ?? ''`.
    seller_gstin: String,
    base: String,
    /// A setting TS's `validateConfig` would throw on (a TypeError): every call hands back.
    broken: Option<String>,
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("shadowfax: {}", why.into()))
}

fn rejected(message: String) -> CourierErr {
    CourierErr::courier(Kind::Rejected, ID, message)
}

// ---- validateConfig ---------------------------------------------------------------------------

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    for k in ["apiToken", "originPincode", "sellerGstin", "baseUrl", "webhookSecret"] {
        if matches!(raw.get(k), Some(v) if !v.is_null() && !v.is_string()) {
            return Ok(Box::new(Shadowfax {
                api_token: String::new(),
                origin_pincode: String::new(),
                seller_gstin: String::new(),
                base: BASE_URL.into(),
                broken: Some(format!("shadowfax: setting {k} is not text (validateConfig throws in TS)")),
            }));
        }
    }
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| s(k).map(|v| js_trim(v).to_string());
    let mut errors: Vec<String> = Vec::new();
    if !t("apiToken").is_some_and(|v| !v.is_empty()) {
        errors.push("API key is required".into());
    }
    if !valid_pincode(t("originPincode").as_deref()) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    let gstin = t("sellerGstin").map(|g| g.to_uppercase());
    if let Some(g) = gstin.as_deref().filter(|g| !g.is_empty()) {
        if !(g.len() == 15 && g.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase())) {
            errors.push("GSTIN must be 15 characters".into());
        }
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["shadowfax.in"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let base = t("baseUrl").filter(|b| !b.is_empty()).unwrap_or_else(|| BASE_URL.to_string());
    Ok(Box::new(Shadowfax {
        api_token: t("apiToken").unwrap_or_default(),
        origin_pincode: t("originPincode").unwrap_or_default(),
        seller_gstin: gstin.unwrap_or_default(),
        base: base.trim_end_matches('/').to_string(),
        broken: None,
    }))
}

// ---- courierFetch through `readableErrors` ------------------------------------------------------

const REASON_KEYS: &[&str] = &[
    "message", "msg", "remarks", "remark", "rmk", "error", "errors", "reason", "error_message", "errormessage", "description", "detail",
    "not_updated_fields", "data", "result",
];

fn url_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(?i)https?://\S+").expect("url regex"))
}

fn secret_key(k: &str) -> bool {
    let l = k.to_lowercase();
    ["token", "key", "secret", "password", "auth", "url", "link", "path"].iter().any(|w| l.contains(w))
}

/// `reasonFrom` (copied from courier_core, which keeps it private).
fn reason_from(v: &Value, depth: u8) -> Option<String> {
    match v {
        Value::String(s) => Some(js_trim(s).to_string()).filter(|s| !s.is_empty()),
        _ if depth > 2 => None,
        Value::Array(a) => {
            let parts: Vec<String> = a.iter().filter_map(|x| reason_from(x, depth + 1)).collect();
            (!parts.is_empty()).then(|| parts.join("; "))
        }
        Value::Object(m) => {
            let mut by_key: Vec<(String, &Value)> = Vec::new();
            for (k, x) in m {
                let l = k.to_lowercase();
                match by_key.iter_mut().find(|(kk, _)| *kk == l) {
                    Some(slot) => slot.1 = x,
                    None => by_key.push((l, x)),
                }
            }
            for key in REASON_KEYS {
                let Some((_, x)) = by_key.iter().find(|(k, _)| k == key) else { continue };
                let Some(found) = reason_from(x, depth + 1) else { continue };
                return Some(if *key == "not_updated_fields" { format!("not updated: {found}") } else { found });
            }
            None
        }
        _ => None,
    }
}

fn scrub(v: &Value) -> Option<Value> {
    Some(match v {
        Value::String(s) => Value::String(url_re().replace_all(s, "[link]").into_owned()),
        Value::Array(a) => Value::Array(a.iter().map(|x| scrub(x).unwrap_or(Value::Null)).collect()),
        Value::Object(m) => Value::Object(m.iter().filter(|(k, _)| !secret_key(k)).filter_map(|(k, x)| scrub(x).map(|y| (k.clone(), y))).collect()),
        other => other.clone(),
    })
}

fn body_snippet(body: &Value) -> Option<String> {
    let s = serde_json::to_string(&scrub(body)?).ok()?;
    (!matches!(s.as_str(), "{}" | "[]" | "null")).then_some(s)
}

enum Empty {
    Empty,
    Html,
}

/// `readRefusal` (copied from courier_core).
fn read_refusal(text: &str) -> (Option<String>, Option<Empty>) {
    if js_trim(text).is_empty() {
        return (None, Some(Empty::Empty));
    }
    let reason = match serde_json::from_str::<Value>(text) {
        Ok(body) => reason_from(&body, 0).or_else(|| body_snippet(&body)),
        Err(_) => {
            static HTML: OnceLock<regex::Regex> = OnceLock::new();
            if HTML.get_or_init(|| regex::Regex::new(r"(?i)<[a-z!]").expect("html regex")).is_match(text) {
                return (None, Some(Empty::Html));
            }
            Some(url_re().replace_all(js_trim(text), "[link]").into_owned())
        }
    };
    let Some(reason) = reason.filter(|r| !r.is_empty()) else { return (None, Some(Empty::Empty)) };
    static WS: OnceLock<regex::Regex> = OnceLock::new();
    let flat = WS.get_or_init(|| regex::Regex::new(r"\s+").expect("ws regex")).replace_all(&reason, " ").into_owned();
    let units: Vec<u16> = flat.encode_utf16().collect();
    if units.len() > 200 {
        let cut = String::from_utf16_lossy(&units[..199]);
        return (Some(format!("{cut}…")), None);
    }
    (Some(flat), None)
}

/// `res.text()`: UTF-8 with bad sequences replaced, a leading BOM dropped.
fn body_text(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    text.strip_prefix('\u{feff}').unwrap_or(&text).to_string()
}

fn timeout_err() -> CourierErr {
    CourierErr::courier(Kind::Timeout, ID, format!("{ID} did not answer within {TIMEOUT_MS}ms."))
}

/// `courierFetch(.., { fetchImpl: readableErrors(fetch) })`: the status Shadowfax answered with
/// (`x-shadowfax-status` for 304 / 400 / 404) and the body text.
async fn fetch(req: reqwest::RequestBuilder) -> CResult<(u16, String)> {
    mark_sent();
    let res = match req.timeout(std::time::Duration::from_millis(TIMEOUT_MS)).send().await {
        Ok(r) => r,
        Err(e) if e.is_timeout() => return Err(timeout_err()),
        Err(_) => return Err(CourierErr::courier(Kind::Unavailable, ID, format!("Could not reach {ID}."))),
    };
    let status = res.status().as_u16();
    if READABLE.contains(&status) {
        if status == 304 {
            return Ok((status, "{}".into()));
        }
        // Read inside the wrapper: a failure here is a timeout or "could not reach".
        return match res.bytes().await {
            Ok(b) => Ok((status, body_text(&b))),
            Err(e) if e.is_timeout() => Err(timeout_err()),
            Err(_) => Err(CourierErr::courier(Kind::Unavailable, ID, format!("Could not reach {ID}."))),
        };
    }
    let with_status = |kind: Kind, message: String, reason: Option<String>| CourierErr::Courier { kind, provider: ID.to_string(), message, status: Some(status), detail: None, reason };
    if status == 401 || status == 403 {
        return Err(with_status(Kind::Auth, format!("{ID} rejected the credentials."), None));
    }
    if status == 429 {
        return Err(with_status(Kind::RateLimited, format!("{ID} is rate limiting us."), None));
    }
    let ok = (200..300).contains(&status);
    let bytes = match res.bytes().await {
        Ok(b) => b.to_vec(),
        Err(e) if e.is_timeout() => return Err(timeout_err()),
        Err(_) if ok => return Err(CourierErr::port("courier body could not be read")),
        Err(_) => Vec::new(),
    };
    if !ok {
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let (reason, empty) = if status < 500 { read_refusal(&text) } else { (None, None) };
        let why = match empty {
            Some(Empty::Empty) => " with an empty reply, no reason given",
            Some(Empty::Html) => " with an error page, no reason given",
            None => "",
        };
        let message = match &reason {
            Some(r) => format!("{ID} refused the request: {r}"),
            None => format!("{ID} returned HTTP {status}{why}."),
        };
        return Err(with_status(Kind::Unavailable, message, reason));
    }
    Ok((status, body_text(&bytes)))
}

// ---- mapping.ts ---------------------------------------------------------------------------------

/// `rupees(paise)`: `Math.round(paise) / 100`, as JSON.
fn rupees(paise: Option<&Value>) -> CResult<Value> {
    js_num_value(js_round(js_number(paise)?) / 100.0)
}

/// A string TS calls string methods on (`.replace`, `.slice`, `.toLowerCase`).
fn text<'a>(v: Option<&'a Value>, what: &str) -> CResult<&'a str> {
    match v {
        Some(Value::String(s)) => Ok(s),
        _ => Err(port(format!("{what} is not text"))),
    }
}

/// `phone10(raw)`: the last ten digits.
fn phone10(v: Option<&Value>) -> CResult<String> {
    let d: Vec<u8> = text(v, "phone")?.bytes().filter(u8::is_ascii_digit).collect();
    let from = d.len().saturating_sub(10);
    Ok(String::from_utf8_lossy(&d[from..]).into_owned())
}

/// `Math.max(Math.ceil(grams), 1)`.
fn grams(v: Option<&Value>) -> CResult<Value> {
    js_num_value(js_max(js_number(v)?.ceil(), 1.0))
}

/// `[a, b, ..].filter(Boolean).join(', ')`.
fn join_truthy(parts: &[Option<&Value>]) -> CResult<String> {
    let mut out = Vec::new();
    for p in parts {
        if truthy(*p) {
            out.push(js_string(*p)?);
        }
    }
    Ok(out.join(", "))
}

/// `describeErrors(errors, fallback)`.
fn describe_errors(errors: Option<&Value>, fallback: Option<&Value>) -> CResult<String> {
    if let Some(Value::String(s)) = errors {
        let t = js_trim(s);
        if !t.is_empty() {
            return Ok(t.to_string());
        }
    }
    if let Some(e @ (Value::Object(_) | Value::Array(_))) = errors {
        let flat = js_json(e)?;
        if !flat.is_empty() && flat != "{}" {
            return js_slice16(&flat, 300);
        }
    }
    let f = match fallback {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => js_trim(s).to_string(),
        Some(_) => return Err(port("message is not text")),
    };
    Ok(if f.is_empty() { "no detail returned".into() } else { f })
}

/// `party(a)`.
fn party(a: Option<&Value>) -> CResult<Value> {
    let mut m = Map::new();
    js_put(&mut m, "name", js_prop(a, "name")?);
    m.insert("contact".into(), json!(phone10(js_prop(a, "phone")?)?));
    js_put(&mut m, "address_line_1", js_prop(a, "line1")?);
    m.insert("address_line_2".into(), js_prop(a, "line2")?.filter(|v| !v.is_null()).cloned().unwrap_or_else(|| json!("")));
    js_put(&mut m, "city", js_prop(a, "city")?);
    js_put(&mut m, "state", js_prop(a, "state")?);
    m.insert("pincode".into(), js_num_value(js_number(js_prop(a, "pincode")?)?)?);
    Ok(Value::Object(m))
}

fn lines(input: &Value) -> CResult<&Vec<Value>> {
    match input.get("lines") {
        Some(Value::Array(a)) => Ok(a),
        _ => Err(port("lines is not a list")),
    }
}

/// `l.title.slice(0, 200)`.
fn title200(l: &Value) -> CResult<String> {
    js_slice16(text(js_prop(Some(l), "title")?, "line title")?, 200)
}

/// `{ quantity: l.quantity }`.
fn quantity(l: &Value) -> CResult<Value> {
    let mut q = Map::new();
    js_put(&mut q, "quantity", js_prop(Some(l), "quantity")?);
    Ok(Value::Object(q))
}

/// `forwardBody(input)`.
fn forward_body(input: &Value) -> CResult<Value> {
    let cod = input.get("paymentMode").and_then(Value::as_str) == Some("cod");
    let order_id = js_slice16(text(input.get("orderId"), "orderId")?, 8)?;
    let mut od = Map::new();
    od.insert("client_order_id".into(), json!(format!("{}-{order_id}", js_string(input.get("orderNumber"))?)));
    od.insert("actual_weight".into(), grams(input.get("weightGrams"))?);
    od.insert("volumetric_weight".into(), json!(0));
    od.insert("product_value".into(), rupees(input.get("valuePaise"))?);
    od.insert("payment_mode".into(), json!(if cod { "COD" } else { "Prepaid" }));
    od.insert("cod_amount".into(), if cod { rupees(input.get("codAmountPaise"))? } else { json!(0) });
    od.insert("total_amount".into(), rupees(input.get("valuePaise"))?);
    let mut products = Vec::new();
    let customer = party(input.get("to"))?;
    let pickup = party(input.get("from"))?;
    let rts = party(input.get("from"))?;
    for l in lines(input)? {
        let mut p = Map::new();
        p.insert("sku_name".into(), json!(title200(l)?));
        p.insert("price".into(), rupees(js_prop(Some(l), "unitPricePaise")?)?);
        p.insert("additional_details".into(), quantity(l)?);
        products.push(Value::Object(p));
    }
    let mut m = Map::new();
    m.insert("order_type".into(), json!("marketplace"));
    m.insert("order_details".into(), Value::Object(od));
    m.insert("customer_details".into(), customer);
    m.insert("pickup_details".into(), pickup);
    m.insert("rts_details".into(), rts);
    m.insert("product_details".into(), Value::Array(products));
    Ok(Value::Object(m))
}

/// `reverseBody(input, sellerGstin)`.
fn reverse_body(input: &Value, seller_gstin: &str) -> CResult<Value> {
    let to = input.get("to");
    let from = input.get("from");
    let mut m = Map::new();
    js_put(&mut m, "client_order_number", input.get("reference"));
    js_put(&mut m, "warehouse_name", js_prop(to, "name")?);
    m.insert("warehouse_address".into(), json!(join_truthy(&[js_prop(to, "line1")?, js_prop(to, "line2")?, js_prop(to, "city")?])?));
    m.insert("destination_pincode".into(), js_num_value(js_number(js_prop(to, "pincode")?)?)?);
    m.insert("total_amount".into(), rupees(input.get("valuePaise"))?);
    m.insert("price".into(), rupees(input.get("valuePaise"))?);
    m.insert("pickup_type".into(), json!("regular"));
    let mut addr = Map::new();
    addr.insert("address_line".into(), json!(join_truthy(&[js_prop(from, "line1")?, js_prop(from, "line2")?])?));
    js_put(&mut addr, "city", js_prop(from, "city")?);
    addr.insert("country".into(), json!("India"));
    addr.insert("pincode".into(), js_num_value(js_number(js_prop(from, "pincode")?)?)?);
    js_put(&mut addr, "name", js_prop(from, "name")?);
    addr.insert("phone_number".into(), json!(phone10(js_prop(from, "phone")?)?));
    m.insert("address_attributes".into(), Value::Object(addr));
    let mut w = Map::new();
    w.insert("actual_weight".into(), grams(input.get("weightGrams"))?);
    w.insert("volumetric_weight".into(), json!(0));
    m.insert("weight_details".into(), Value::Object(w));
    let mut skus = Vec::new();
    for l in lines(input)? {
        let mut k = Map::new();
        k.insert("name".into(), json!(title200(l)?));
        k.insert("price".into(), rupees(js_prop(Some(l), "unitPricePaise")?)?);
        k.insert("return_reason".into(), json!("Customer return"));
        k.insert("qc_required".into(), json!("false"));
        let mut sd = Map::new();
        js_put(&mut sd, "regd_name", js_prop(to, "name")?);
        js_put(&mut sd, "regd_address", js_prop(to, "line1")?);
        js_put(&mut sd, "state", js_prop(to, "state")?);
        sd.insert("gstin".into(), json!(seller_gstin));
        k.insert("seller_details".into(), Value::Object(sd));
        k.insert("taxes".into(), json!({ "cgst_amount": 0, "sgst_amount": 0, "igst_amount": 0, "total_tax_amount": 0 }));
        k.insert("hsn_code".into(), json!(""));
        js_put(&mut k, "invoice_id", input.get("reference"));
        k.insert("additional_details".into(), quantity(l)?);
        skus.push(Value::Object(k));
    }
    m.insert("skus_attributes".into(), Value::Array(skus));
    Ok(Value::Object(m))
}

/// `ndrBody(input)`.
fn ndr_body(input: &Value) -> CResult<Value> {
    let (address, phone, name) = (input.get("address"), input.get("phone"), input.get("name"));
    let details = if truthy(js_or(address, js_or(phone, name))) {
        let mut d = Map::new();
        if truthy(name) {
            js_put(&mut d, "name", name);
        }
        if truthy(phone) {
            d.insert("contact".into(), json!(phone10(phone)?));
        }
        if truthy(address) {
            js_put(&mut d, "address_line_1", address);
        }
        Some(Value::Object(d))
    } else {
        None
    };
    let rto = input.get("action").and_then(Value::as_str) == Some("rto");
    let mut m = Map::new();
    js_put(&mut m, "awb_number", input.get("waybill"));
    m.insert("status".into(), json!(if rto { "rto" } else { "reopen_ndr" }));
    if !rto {
        if let Some(d) = details {
            m.insert("delivery_details".into(), d);
        }
    }
    if truthy(input.get("comment")) {
        js_put(&mut m, "remarks", input.get("comment"));
    }
    Ok(Value::Object(m))
}

/// `s.toLowerCase()` then runs of `[\s-]` as `_`.
fn underscored(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut run = false;
    for c in s.chars() {
        if js_ws(c) || c == '-' {
            if !run {
                out.push('_');
            }
            run = true;
        } else {
            out.push(c);
            run = false;
        }
    }
    out
}

/// `mapShadowfaxStatus(raw)`.
fn map_status(v: Option<&Value>) -> CResult<&'static str> {
    let raw = match v {
        None | Some(Value::Null) => "",
        Some(Value::String(s)) => s.as_str(),
        Some(_) => return Err(port("status is not text")),
    };
    let lower = raw.to_lowercase();
    let s = underscored(js_trim(&lower));
    let s = s.as_str();
    Ok(if s == "delivered" {
        "delivered"
    } else if s.starts_with("rts") || s.starts_with("rto") || s == "returned_to_client" {
        "rto"
    } else if s.starts_with("cancelled") {
        "cancelled"
    } else if s == "ofd" || s == "out_for_delivery" {
        "out_for_delivery"
    } else if ["picked", "received_from_client_warehouse", "recd_at_rev_hub"].contains(&s) {
        "picked_up"
    } else if [
        "new",
        "assigned",
        "assigned_for_pickup",
        "assigned_for_seller_pickup",
        "ofp",
        "out_for_pickup",
        "pickup_not_attempted",
        "pickup_on_hold",
        "seller_initiated_delay",
        "seller_not_contactable",
    ]
    .contains(&s)
    {
        "created"
    } else {
        "in_transit"
    })
}

/// `/undeliver|ndr/i.test(text)` (an ASCII pattern: JS `/i` without `u` folds ASCII only).
fn says_undelivered(t: &str) -> bool {
    let l = t.to_ascii_lowercase();
    l.contains("undeliver") || l.contains("ndr")
}

/// `scanDescription(statusId, remarks)`: the wording as TS has it (possibly not text).
/// `status_id` was already read as text (or nothing) by `map_status`.
fn scan_description(status_id: Option<&Value>, remarks: Option<&Value>) -> CResult<Value> {
    let picked = js_or(remarks, status_id);
    let text_v = if truthy(picked) { picked.cloned().unwrap_or(Value::Null) } else { json!("") };
    let id = match status_id {
        Some(Value::String(s)) => underscored(&s.to_lowercase()),
        _ => String::new(),
    };
    let attempt = ["nc", "na", "cid", "on_hold", "not_contactable", "not_attempted"].contains(&id.as_str());
    if !attempt {
        return Ok(text_v);
    }
    let text_s = js_string(Some(&text_v))?;
    Ok(if says_undelivered(&text_s) { text_v } else { json!(format!("Undelivered: {text_s}")) })
}

/// `shadowfaxTime(raw, assumeIst)`: only the ISO forms JS's `Date` reads for certain are read
/// here; anything else hands back.
fn shadowfax_time(v: Option<&Value>, assume_ist: bool) -> CResult<String> {
    if !truthy(v) {
        return Ok(EPOCH_ISO.into());
    }
    let raw = text(v, "scan time")?;
    static ZONE: OnceLock<regex::Regex> = OnceLock::new();
    static ISO: OnceLock<regex::Regex> = OnceLock::new();
    let has_zone = ZONE.get_or_init(|| regex::Regex::new(r"[zZ]|[+-][0-9]{2}:?[0-9]{2}$").expect("zone")).is_match(raw);
    let iso = if has_zone { raw.to_string() } else { format!("{}{}", raw.replacen(' ', "T", 1), if assume_ist { "+05:30" } else { "Z" }) };
    let re = ISO.get_or_init(|| {
        regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{3}))?)?(Z|([+-])([0-9]{2}):([0-9]{2}))$").expect("iso")
    });
    let Some(c) = re.captures(&iso) else { return Err(port(format!("a scan time JS may read differently: {raw}"))) };
    let n = |i: usize| c.get(i).map_or(0, |m| m.as_str().parse::<u32>().unwrap_or(99));
    let (y, mo, d, h, mi, s, ms) = (n(1) as i32, n(2), n(3), n(4), n(5), n(6), n(7));
    let Some(day) = chrono::NaiveDate::from_ymd_opt(y, mo, d) else { return Err(port(format!("a scan date JS may read differently: {raw}"))) };
    if h > 23 || mi > 59 || s > 59 {
        return Err(port(format!("a scan time JS may read differently: {raw}")));
    }
    let Some(local) = day.and_hms_milli_opt(h, mi, s, ms) else { return Err(port("scan time")) };
    let offset_min: i64 = if c.get(9).is_some() {
        let (oh, om) = (n(10), n(11));
        if oh > 23 || om > 59 {
            return Err(port(format!("a scan zone JS may read differently: {raw}")));
        }
        let m = i64::from(oh * 60 + om);
        if &c[9] == "-" {
            -m
        } else {
            m
        }
    } else {
        0
    };
    let utc = local - chrono::Duration::minutes(offset_min);
    if !(0..=9999).contains(&chrono::Datelike::year(&utc)) {
        return Err(port("a year JS prints in the extended form"));
    }
    Ok(utc.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

/// `isReverseAwb`: `/^R\d/`.
fn is_reverse_awb(awb: &str) -> bool {
    let b = awb.as_bytes();
    b.len() >= 2 && b[0] == b'R' && b[1].is_ascii_digit()
}

// ---- Provider -----------------------------------------------------------------------------------

impl Shadowfax {
    fn ready(&self) -> CResult<()> {
        match &self.broken {
            Some(why) => Err(CourierErr::port(why.clone())),
            None => Ok(()),
        }
    }

    /// `call(path, body)`: the parsed body (`{}` for an empty one) and the status Shadowfax
    /// answered with.
    async fn call(&self, path: &str, body: Option<&Value>) -> CResult<(Value, u16)> {
        self.ready()?;
        let body = body.map(js_json).transpose()?;
        let method = if body.is_some() { Method::POST } else { Method::GET };
        let mut req = request(method, &format!("{}{path}", self.base)).header("Authorization", format!("Token {}", self.api_token)).header("Accept", "application/json");
        if let Some(b) = body {
            req = req.header("Content-Type", "application/json").body(b);
        }
        let (status, text) = fetch(req).await?;
        let data = if js_trim(&text).is_empty() { Value::Object(Map::new()) } else { courier_json(ID, &text)? };
        Ok((data, status))
    }

    /// `serviceable(service, pincode)`.
    async fn serviceable(&self, service: &str, pincode: Option<&Value>) -> CResult<bool> {
        let pin = js_string(pincode)?;
        let qs = form_query(&[("service", service.to_string()), ("page", "1".into()), ("count", "10".into()), ("pincodes", pin)]);
        let (data, status) = self.call(&format!("/v1/clients/serviceability/?{qs}"), None).await?;
        let Value::Array(rows) = data else { return Ok(false) };
        if status != 200 {
            return Ok(false);
        }
        let want = match pincode {
            Some(Value::String(s)) => Some(s.as_str()),
            _ => None,
        };
        for row in &rows {
            let code = js_string(js_prop(Some(row), "code")?)?;
            if want == Some(code.as_str()) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn serviceability(&self, q: &Value) -> CResult<Value> {
        let ok = self.serviceable("customer_delivery", q.get("destinationPincode")).await?;
        Ok(json!({
            "provider": ID,
            "serviceable": ok,
            "codAvailable": ok,
            "prepaidAvailable": ok,
            "minTransitDays": null,
            "maxTransitDays": null,
            "reason": if ok { Value::Null } else { json!("Shadowfax does not deliver to this PIN code.") },
        }))
    }

    /// `labelUrl(awb)` with its `.catch(() => undefined)`: the booking already happened, so no
    /// failure here (not even a branch api-rs cannot read) may turn it into an error.
    async fn label_url(&self, awb: &Value) -> Option<Value> {
        let mut b = Map::new();
        b.insert("awb_number".into(), awb.clone());
        b.insert("file_type".into(), json!("pdf"));
        let (data, _) = self.call("/client/generate_label/", Some(&Value::Object(b))).await.ok()?;
        let inner = js_prop(Some(&data), "data").ok()?;
        js_oprop(inner, "label_url").cloned()
    }

    async fn create(&self, input: &Value) -> CResult<Value> {
        let body = forward_body(input)?;
        let (data, _) = self.call("/v3/clients/orders/", Some(&body)).await?;
        let inner = js_prop(Some(&data), "data")?;
        let awb = js_oprop(inner, "awb_number");
        if !truthy(awb) {
            let said = describe_errors(data.get("errors"), data.get("message"))?;
            return Err(rejected(format!("Shadowfax rejected the order: {said}")));
        }
        let awb = awb.cloned().unwrap_or(Value::Null);
        let label = self.label_url(&awb).await;
        let provider_ref = js_or(js_oprop(inner, "client_order_id"), Some(&awb)).cloned().unwrap_or(Value::Null);
        let mut out = Map::new();
        out.insert("waybill".into(), awb);
        out.insert("providerRef".into(), provider_ref);
        js_put(&mut out, "labelUrl", label.as_ref());
        Ok(Value::Object(out))
    }

    async fn create_return(&self, input: &Value) -> CResult<Value> {
        let body = reverse_body(input, &self.seller_gstin)?;
        let (data, _) = self.call("/v3/clients/requests", Some(&body)).await?;
        let awb = js_prop(Some(&data), "client_request_id")?;
        if !truthy(awb) || data.get("message").and_then(Value::as_str) == Some("Failure") {
            let said = describe_errors(data.get("errors"), data.get("message"))?;
            return Err(rejected(format!("Shadowfax rejected the return pickup: {said}")));
        }
        let provider_ref = js_or(data.get("client_order_number"), awb).cloned().unwrap_or(Value::Null);
        Ok(json!({ "waybill": awb.cloned().unwrap_or(Value::Null), "providerRef": provider_ref }))
    }

    /// `(list ?? []).map(..)`: a list, or nothing.
    fn rows<'v>(v: Option<&'v Value>, what: &str) -> CResult<&'v [Value]> {
        match v {
            None | Some(Value::Null) => Ok(&[]),
            Some(Value::Array(a)) => Ok(a),
            Some(_) => Err(port(format!("{what} is not a list"))),
        }
    }

    async fn track_forward(&self, awb: &str) -> CResult<Option<Value>> {
        let (data, status) = self.call(&format!("/v4/clients/orders/{}/track/", enc(awb)), None).await?;
        let order = js_prop(Some(&data), "order_details")?;
        if status != 200 || !truthy(order) {
            return Ok(None);
        }
        let mut events: Vec<(String, Value)> = Vec::new();
        for e in Self::rows(data.get("tracking_details"), "tracking_details")? {
            let at = shadowfax_time(js_prop(Some(e), "created")?, true)?;
            let id_or = js_or(js_prop(Some(e), "status_id")?, js_prop(Some(e), "status")?);
            let st = map_status(id_or)?;
            let description = scan_description(id_or, js_prop(Some(e), "remarks")?)?;
            let loc = js_prop(Some(e), "location")?;
            let mut m = Map::new();
            m.insert("at".into(), json!(at));
            m.insert("status".into(), json!(st));
            m.insert("description".into(), description);
            if truthy(loc) {
                js_put(&mut m, "location", loc);
            }
            events.push((at, Value::Object(m)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let mut out = Map::new();
        out.insert("waybill".into(), json!(awb));
        out.insert("status".into(), json!(map_status(js_or(js_oprop(order, "status_id"), js_oprop(order, "status")))?));
        out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.1).collect()));
        let url = js_oprop(order, "customer_track_url");
        if truthy(url) {
            js_put(&mut out, "trackingUrl", url);
        }
        match js_oprop(order, "promised_delivery_date") {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) => {
                let d = js_slice16(s, 10)?;
                if !d.is_empty() {
                    out.insert("expectedDate".into(), json!(d));
                }
            }
            Some(_) => return Err(port("promised_delivery_date is not text")),
        }
        Ok(Some(Value::Object(out)))
    }

    async fn track_reverse(&self, awb: &str) -> CResult<Option<Value>> {
        let (data, status) = self.call(&format!("/v4/clients/requests/{}", enc(awb)), None).await?;
        if status != 200 || !truthy(js_prop(Some(&data), "status")?) {
            return Ok(None);
        }
        let mut events: Vec<(String, Value)> = Vec::new();
        for h in Self::rows(data.get("pickup_request_state_histories"), "pickup_request_state_histories")? {
            let at = shadowfax_time(js_prop(Some(h), "created_at")?, false)?;
            let state = js_prop(Some(h), "state")?;
            let st = map_status(state)?;
            let said = js_or(js_prop(Some(h), "comment")?, state);
            let description = if truthy(said) { said.cloned().unwrap_or(Value::Null) } else { json!("") };
            let loc = js_prop(Some(h), "current_location")?;
            let mut m = Map::new();
            m.insert("at".into(), json!(at));
            m.insert("status".into(), json!(st));
            m.insert("description".into(), description);
            if truthy(loc) {
                js_put(&mut m, "location", loc);
            }
            events.push((at, Value::Object(m)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(Some(json!({
            "waybill": awb,
            "status": map_status(data.get("status"))?,
            "events": events.into_iter().map(|e| e.1).collect::<Vec<_>>(),
        })))
    }

    async fn tracking(&self, waybill: &str) -> CResult<Value> {
        let reverse_first = is_reverse_awb(waybill);
        for reverse in [reverse_first, !reverse_first] {
            let found = if reverse { self.track_reverse(waybill).await? } else { self.track_forward(waybill).await? };
            if let Some(t) = found {
                return Ok(t);
            }
        }
        Err(CourierErr::courier(Kind::BadResponse, ID, "Shadowfax has no record of this AWB."))
    }

    async fn cancel_inner(&self, waybill: &str) -> CResult<()> {
        let paths = if is_reverse_awb(waybill) { [REVERSE_CANCEL, FORWARD_CANCEL] } else { [FORWARD_CANCEL, REVERSE_CANCEL] };
        let mut last: Option<(Value, u16)> = None;
        for path in paths {
            let mut b = Map::new();
            b.insert("request_id".into(), json!(waybill));
            b.insert("cancel_remarks".into(), json!("Cancelled by Client"));
            let (data, http) = self.call(path, Some(&Value::Object(b))).await?;
            if http == 304 {
                return Ok(());
            }
            // `{ ...data }`: only an object's own fields come through.
            let code = js_oprop(Some(&data), "responseCode");
            let code_ok = match code {
                None | Some(Value::Null) => true,
                Some(Value::Number(n)) => n.as_f64() == Some(200.0),
                Some(_) => false,
            };
            if http == 200 && code_ok {
                return Ok(());
            }
            last = Some((data, http));
            if http != 404 {
                break;
            }
        }
        let data = last.map(|l| l.0);
        let said = js_or(js_oprop(data.as_ref(), "responseMsg"), js_oprop(data.as_ref(), "message"));
        let said = if truthy(said) { js_string(said)? } else { "no detail returned".into() };
        Err(rejected(format!("Shadowfax did not cancel the order: {said}")))
    }

    async fn ndr(&self, input: &Value) -> CResult<Value> {
        let body = ndr_body(input)?;
        let (data, status) = self.call("/v3/clients/order_update/", Some(&body)).await?;
        let failed = status != 200 || js_prop(Some(&data), "message")?.and_then(Value::as_str) == Some("Failure") || {
            let code = js_prop(Some(&data), "responseCode")?;
            let n = if nullish(code) { 200.0 } else { js_number(code)? };
            n >= 400.0
        };
        if failed {
            let said = describe_errors(js_prop(Some(&data), "errors")?, data.get("message"))?;
            return Err(rejected(format!("Shadowfax rejected the NDR action: {said}")));
        }
        Ok(json!({ "accepted": true }))
    }

    async fn verify(&self) -> CResult<Value> {
        let path = format!("/v1/clients/serviceability/?service=customer_delivery&page=1&count=1&pincodes={}", self.origin_pincode);
        match self.call(&path, None).await {
            Ok(_) => Ok(json!({ "ok": true, "message": format!("Connected to Shadowfax at {}.", self.base) })),
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                "ok": false,
                "message": "Shadowfax rejected the API key. Check it is the key for this environment (staging and production keys differ).",
            })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(CourierErr::Port(w)) => Err(CourierErr::Port(w)),
        }
    }
}

impl Courier for Shadowfax {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "createReturnPickup" | "ndrAction" | "parseWebhook")
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.serviceability(q))
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create(input))
    }
    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create_return(input))
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(self.tracking(waybill))
    }
    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(self.cancel_inner(waybill))
    }
    fn ndr_action<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.ndr(input))
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(self.verify())
    }
}
