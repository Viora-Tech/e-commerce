//! Blue Dart (packages/shipping-bluedart): `validateConfig`, the API Gateway transport
//! (`BluedartGateway`: JWT minted from Client ID + secret, cached per app, minted again once on a
//! 401/403), `checkServiceability` (PIN lookup + transit time), `createShipment` (GenerateWayBill,
//! label inside the answer), `cancel`, `schedulePickup` (RegisterPickup), `track` and
//! `verifyCredentials`.
//!
//! Blue Dart has no rates, trackMany, getLabel, NDR or return pickup in TS either.
//!
//! The label PDF a booking carries comes back as `labelDocument: { contentType, bodyBase64 }`
//! (TS has `body: Uint8Array`, which has no JSON form).
//!
//! Every TS coercion is mirrored; where TS would throw a TypeError the error is a Port marked
//! "(TS throws here)" so that the two catch-all spots in TS (`transitDays`, and DTDC's label after
//! a booking) can tell "TS throws, and catches it" from "api-rs is unsure".

use super::courier_core::{
    form_query, js_coalesce, js_json, js_max, js_number, js_num_value, js_oprop, js_prop, js_put, js_round, js_slice16, js_str_to_number, js_string,
    js_trim, js_ws, mark_sent, request, truthy, valid_pincode, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS,
};
use super::courier_delhivery::base_url_problem;
use base64::Engine;
use chrono::Utc;
use reqwest::Method;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const ID: &str = "bluedart";
const LABEL: &str = "Blue Dart";
const BASE_URL: &str = "https://apigateway.bluedart.com";
const CAPS: &[&str] = &["serviceability", "create_shipment", "label", "pickup", "tracking", "cancel"];

const P_TOKEN: &str = "/in/transportation/token/v1/login";
const P_WAYBILL: &str = "/in/transportation/waybill/v1/GenerateWayBill";
const P_CANCEL: &str = "/in/transportation/waybill/v1/CancelWaybill";
const P_PICKUP: &str = "/in/transportation/pickup/v1/RegisterPickup";
const P_PINCODE: &str = "/in/transportation/finder/v1/GetServicesforPincode";
const P_TRANSIT: &str = "/in/transportation/transit/v1/GetDomesticTransitTimeForPinCodeandProduct";
const P_TRACKING: &str = "/in/transportation/tracking/v1";

const BOOKING_TIMEOUT_MS: u64 = 20_000;
const TOKEN_MARGIN_MS: f64 = 60_000.0;
const TOKEN_FALLBACK_MS: f64 = 30.0 * 60_000.0;
const NOT_SERVED: &str = "Blue Dart does not currently deliver to this PIN code.";
const DEFAULT_REASON: &str = "Blue Dart rejected the request.";
const AREA_HINT: &str = " Check the origin area code in Apps → Blue Dart → Connect matches your origin PIN code.";
const EPOCH: &str = "1970-01-01T00:00:00.000Z";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[
            ("clientId", false),
            ("clientSecret", true),
            ("loginId", false),
            ("licenceKey", true),
            ("customerCode", false),
            ("originArea", false),
            ("originPincode", false),
            ("baseUrl", false),
            ("surfaceMode", false),
            ("registerPickup", false),
            ("pickupAddress", false),
            ("pickupPhone", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct BlueDart {
    client_id: String,
    client_secret: String,
    login_id: String,
    licence_key: String,
    customer_code: String,
    origin_area: String,
    origin_pincode: String,
    base: String,
    product_code: &'static str,
    register_pickup: bool,
    pickup_address: Option<String>,
    pickup_phone: Option<String>,
    token_key: String,
}

// ---- Shared JS helpers (also used by courier_dtdc) --------------------------------------------

const THROWS: &str = " (TS throws here)";

fn port(why: impl std::fmt::Display) -> CourierErr {
    CourierErr::port(format!("bluedart: {why}"))
}

/// A spot where TS throws (a TypeError, an Invalid Date): a Port marked so catch-alls can tell.
pub(super) fn thrown(id: &str, why: &str) -> CourierErr {
    CourierErr::port(format!("{id}: {why}{THROWS}"))
}

/// Whether a Port stands for something TS throws (and a TS catch-all would swallow).
pub(super) fn is_thrown(e: &CourierErr) -> bool {
    matches!(e, CourierErr::Port(m) if m.ends_with(THROWS) || m.ends_with("(a TypeError in TS)"))
}

/// A TS `catch {}` around a call: errors become None, except a Port api-rs is unsure about.
pub(super) fn swallow<T>(r: CResult<T>) -> CResult<Option<T>> {
    match r {
        Ok(v) => Ok(Some(v)),
        Err(e @ CourierErr::Port(_)) if !is_thrown(&e) => Err(e),
        Err(_) => Ok(None),
    }
}

/// A value TS calls a string method on: a string, else TS throws (arrays have `slice`: unsure).
pub(super) fn need_str<'a>(id: &str, v: Option<&'a Value>, what: &str, arrays_have_it: bool) -> CResult<&'a str> {
    match v {
        Some(Value::String(s)) => Ok(s.as_str()),
        Some(Value::Array(_)) if arrays_have_it => Err(CourierErr::port(format!("{id}: {what} is a list"))),
        _ => Err(thrown(id, &format!("{what} is not text"))),
    }
}

/// A value TS calls `toUpperCase`/`toLowerCase` on after `?? ''`.
pub(super) fn str_or_nullish<'a>(id: &str, v: Option<&'a Value>, what: &str) -> CResult<Option<&'a str>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(thrown(id, &format!("{what} is not text"))),
    }
}

/// `x?.[0]`.
pub(super) fn index0(v: Option<&Value>) -> Option<Value> {
    match v {
        Some(Value::Array(a)) => a.first().cloned(),
        Some(Value::Object(m)) => m.get("0").cloned(),
        Some(Value::String(s)) => s.chars().next().map(|c| Value::String(c.to_string())),
        _ => None,
    }
}

/// `phone.replace(/\D/g, '').slice(-10)`.
pub(super) fn digits10(s: &str) -> String {
    let d: Vec<u8> = s.bytes().filter(u8::is_ascii_digit).collect();
    let from = d.len().saturating_sub(10);
    String::from_utf8_lossy(&d[from..]).into_owned()
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `Date.UTC(y, mo, d, h, mi)`: ToIntegerOrInfinity, years 0-99 as 19xx, TimeClip; NaN when invalid.
pub(super) fn js_date_utc(y: f64, mo: f64, d: f64, h: f64, mi: f64) -> f64 {
    if ![y, mo, d, h, mi].iter().all(|x| x.is_finite()) {
        return f64::NAN;
    }
    let (mut y, mo, d, h, mi) = (y.trunc(), mo.trunc(), d.trunc(), h.trunc(), mi.trunc());
    if (0.0..=99.0).contains(&y) {
        y += 1900.0;
    }
    let ym = y + (mo / 12.0).floor();
    if ym.abs() > 400_000.0 {
        return f64::NAN;
    }
    let mn = mo.rem_euclid(12.0);
    let day = days_from_civil(ym as i64, mn as i64 + 1, 1) as f64 + d - 1.0;
    let t = day * 86_400_000.0 + (h * 3_600_000.0 + mi * 60_000.0);
    if !t.is_finite() || t.abs() > 8.64e15 {
        return f64::NAN;
    }
    t.trunc() + 0.0
}

/// `new Date(ms).toISOString()`: throws (RangeError) for an invalid time.
pub(super) fn js_iso(id: &str, ms: f64) -> CResult<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return Err(thrown(id, "toISOString of an invalid date"));
    }
    let Some(d) = chrono::DateTime::from_timestamp_millis(ms.trunc() as i64) else { return Err(thrown(id, "toISOString of an invalid date")) };
    use chrono::Datelike;
    if !(0..=9999).contains(&d.year()) {
        return Err(CourierErr::port(format!("{id}: a year toISOString writes with six digits")));
    }
    Ok(d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

/// The India calendar day of an instant (`new Date(ms + 330 min).toISOString().slice(0, 10)`).
pub(super) fn india_day(id: &str, ms: f64) -> CResult<String> {
    Ok(js_iso(id, ms + 19_800_000.0)?[..10].to_string())
}

/// Plain base64 every runtime reads the same; anything looser hands back (Buffer reads loosely).
pub(super) fn strict_b64(id: &str, s: &str) -> CResult<Vec<u8>> {
    let body = s.trim_end_matches('=');
    let pad = s.len() - body.len();
    let clean = s.len() % 4 == 0 && pad <= 2 && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/');
    if !clean {
        return Err(CourierErr::port(format!("{id}: label base64 is not plain (Buffer.from reads it loosely)")));
    }
    base64::engine::general_purpose::STANDARD.decode(s).map_err(|_| CourierErr::port(format!("{id}: label base64 is not plain (Buffer.from reads it loosely)")))
}

/// `labelDocument` as JSON.
pub(super) fn label_document(bytes: &[u8]) -> Value {
    json!({ "contentType": "application/pdf", "bodyBase64": base64::engine::general_purpose::STANDARD.encode(bytes) })
}

/// Whether `text` holds `w` between ASCII word boundaries (JS `\b` without the u flag).
pub(super) fn has_word(text: &str, w: &str) -> bool {
    let b = text.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    text.match_indices(w).any(|(i, _)| {
        let before = i == 0 || !word(b[i - 1]);
        let j = i + w.len();
        let after = j >= b.len() || !word(b[j]);
        before && after
    })
}

/// Strict equality of two JSON values (`===`; objects are never the same reference).
pub(super) fn strict_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::String(x)), Some(Value::String(y))) => x == y,
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        (Some(Value::Bool(x)), Some(Value::Bool(y))) => x == y,
        _ => false,
    }
}

/// `String(v)` where JS never throws (objects as "[object Object]", lists joined).
pub(super) fn js_string_any(v: Option<&Value>) -> CResult<String> {
    match v {
        Some(Value::Object(_)) => Ok("[object Object]".into()),
        Some(Value::Array(a)) => {
            let mut parts = Vec::new();
            for x in a {
                parts.push(if x.is_null() { String::new() } else { js_string_any(Some(x))? });
            }
            Ok(parts.join(","))
        }
        other => js_string(other),
    }
}

/// The text a regex `exec` sees for a value (`String(v)`); lists hand back.
fn exec_text(v: Option<&Value>) -> CResult<String> {
    match v {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::Array(_)) => Err(port("a list where a time belongs")),
        other => js_string_any(other),
    }
}

fn sha_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

pub(super) fn now_f() -> f64 {
    now_ms() as f64
}

fn base36(mut n: i64) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n <= 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(D[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn re(cell: &'static OnceLock<regex::Regex>, p: &str) -> &'static regex::Regex {
    cell.get_or_init(|| regex::Regex::new(p).expect("bluedart regex"))
}

// ---- validateConfig ---------------------------------------------------------------------------

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors = Vec::new();
    for (k, msg) in [
        ("clientId", "client ID is required"),
        ("clientSecret", "client secret is required"),
        ("loginId", "login ID is required"),
        ("licenceKey", "licence key is required"),
        ("customerCode", "customer code is required"),
    ] {
        if t(k).is_empty() {
            errors.push(msg.to_string());
        }
    }
    let area = t("originArea");
    if !(area.len() == 3 && area.bytes().all(|b| b.is_ascii_alphabetic())) {
        errors.push("origin area code must be 3 letters".into());
    }
    if !valid_pincode(s("originPincode").map(js_trim)) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["bluedart.com"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let opt = |k: &str| Some(t(k)).filter(|v| !v.is_empty());
    let base = opt("baseUrl").unwrap_or_else(|| BASE_URL.to_string()).trim_end_matches('/').to_string();
    let (client_id, client_secret) = (t("clientId"), t("clientSecret"));
    let token_key = sha_hex(&format!("{base}\0{client_id}\0{client_secret}"));
    Ok(Box::new(BlueDart {
        client_id,
        client_secret,
        login_id: t("loginId"),
        licence_key: t("licenceKey"),
        customer_code: t("customerCode"),
        origin_area: area.to_ascii_uppercase(),
        origin_pincode: t("originPincode"),
        base,
        product_code: if raw.get("surfaceMode") == Some(&json!("true")) { "E" } else { "A" },
        register_pickup: raw.get("registerPickup") != Some(&json!("false")),
        pickup_address: opt("pickupAddress"),
        pickup_phone: opt("pickupPhone"),
        token_key,
    }))
}

// ---- api.ts -----------------------------------------------------------------------------------

/// `bluedartError`, as the raw (truthy) reason value.
fn error_value(body: Option<&Value>) -> CResult<Option<Value>> {
    let Some(Value::Object(m)) = body else { return Ok(None) };
    let nested = index0(m.get("error-response"));
    if truthy(nested.as_ref()) {
        return Ok(Some(error_value(nested.as_ref())?.unwrap_or_else(|| json!(DEFAULT_REASON))));
    }
    let is_error = m.get("IsError") == Some(&Value::Bool(true)) || m.get("IsError") == Some(&json!("true"));
    let info = match m.get("Status") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) => {
            let mut all = Vec::new();
            for s in a {
                let si = js_prop(Some(s), "StatusInformation")?;
                all.push(match si {
                    None | Some(Value::Null) => None,
                    Some(Value::String(x)) => Some(js_trim(x).to_string()),
                    Some(_) => return Err(thrown(ID, "StatusInformation.trim is not a function")),
                });
            }
            all.into_iter().flatten().find(|x| !x.is_empty())
        }
        Some(_) => return Err(thrown(ID, "Status.map is not a function")),
    };
    if !is_error {
        return Ok(None);
    }
    if let Some(i) = info {
        return Ok(Some(Value::String(i)));
    }
    let em = m.get("ErrorMessage");
    Ok(Some(if truthy(em) { em.cloned().unwrap_or(Value::Null) } else { json!(DEFAULT_REASON) }))
}

/// `bluedartError` as text (it ends up in a message).
fn error_text(body: Option<&Value>) -> CResult<Option<String>> {
    match error_value(body)? {
        Some(v) => Ok(Some(js_string(Some(&v))?)),
        None => Ok(None),
    }
}

/// `unwrap(body, key)`.
fn unwrap<'a>(body: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    let b = body?;
    if !(b.is_object() || b.is_array()) {
        return None;
    }
    match b.get(key) {
        Some(v) if !v.is_null() => Some(v),
        _ => Some(b),
    }
}

/// `isYes`: true, or "y"/"yes"/"true" in any case.
fn is_yes(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(true)) => true,
        Some(Value::String(s)) => {
            let t = js_trim(s);
            ["y", "yes", "true"].iter().any(|w| t.eq_ignore_ascii_case(w))
        }
        _ => false,
    }
}

/// `bluedartDate(new Date(ms))`.
fn bd_date(ms: f64) -> String {
    if ms.is_nan() {
        "/Date(NaN)/".into()
    } else {
        format!("/Date({})/", ms as i64)
    }
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/// Date.parse for the ISO forms whose reading is certain; anything else hands back.
fn iso_parse(s: &str) -> CResult<f64> {
    static D: OnceLock<regex::Regex> = OnceLock::new();
    static DT: OnceLock<regex::Regex> = OnceLock::new();
    let ymd = |y: &str, m: &str, d: &str| -> CResult<i64> {
        let (y, m, d) = (y.parse::<i32>().unwrap_or(0), m.parse::<u32>().unwrap_or(0), d.parse::<u32>().unwrap_or(0));
        if chrono::NaiveDate::from_ymd_opt(y, m, d).is_none() {
            return Err(port(format!("a date JS may read differently: {s}")));
        }
        Ok(days_from_civil(i64::from(y), i64::from(m), i64::from(d)))
    };
    if let Some(c) = re(&D, r"^([0-9]{4})-([0-9]{2})-([0-9]{2})$").captures(s) {
        return Ok(ymd(&c[1], &c[2], &c[3])? as f64 * 86_400_000.0);
    }
    if let Some(c) = re(&DT, r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{3}))?)?(Z|[+-][0-9]{2}:[0-9]{2})$").captures(s) {
        let day = ymd(&c[1], &c[2], &c[3])?;
        let n = |i: usize| c.get(i).map_or(0, |m| m.as_str().parse::<i64>().unwrap_or(99));
        let (h, mi, sec, ms) = (n(4), n(5), n(6), n(7));
        if h > 23 || mi > 59 || sec > 59 {
            return Err(port(format!("a date JS may read differently: {s}")));
        }
        let off = match &c[8] {
            "Z" => 0,
            o => {
                let sign = if o.starts_with('-') { -1 } else { 1 };
                let (oh, om) = (o[1..3].parse::<i64>().unwrap_or(99), o[4..6].parse::<i64>().unwrap_or(99));
                if oh > 23 || om > 59 {
                    return Err(port(format!("a date JS may read differently: {s}")));
                }
                sign * (oh * 60 + om)
            }
        };
        return Ok((day * 86_400_000 + h * 3_600_000 + mi * 60_000 + sec * 1000 + ms - off * 60_000) as f64);
    }
    Err(port(format!("a date JS may read differently: {s}")))
}

/// `parseBluedartDate` up to the ms (`toISOString` is the caller's, through [`js_iso`]).
fn parse_bd_ms(date: Option<&Value>, time: Option<&Value>) -> CResult<Option<f64>> {
    if !truthy(date) {
        return Ok(None);
    }
    let s = match date {
        Some(Value::String(s)) => s.as_str(),
        Some(Value::Array(_)) => return Err(port("a list where a date belongs")),
        _ => return Err(thrown(ID, "date.trim is not a function")),
    };
    static MS: OnceLock<regex::Regex> = OnceLock::new();
    if let Some(c) = re(&MS, r"/Date\((-?[0-9]+)").captures(s) {
        return Ok(Some(c[1].parse::<f64>().unwrap_or(f64::NAN)));
    }
    let t = exec_text(time)?;
    static HM: OnceLock<regex::Regex> = OnceLock::new();
    let (h, mi) = match re(&HM, r"^([0-9]{1,2}):?([0-9]{2})").captures(&t) {
        Some(c) => (c[1].parse::<f64>().unwrap_or(0.0), c[2].parse::<f64>().unwrap_or(0.0)),
        None => (0.0, 0.0),
    };
    static NAMED: OnceLock<regex::Regex> = OnceLock::new();
    let named = re(&NAMED, r"^([0-9]{1,2})[\-\x{FEFF}\s&&[^\x{85}]]([A-Za-z]{3})[A-Za-z]*[\-\x{FEFF}\s&&[^\x{85}]]([0-9]{4})");
    if let Some(c) = named.captures(js_trim(s)) {
        let Some(month) = MONTHS.iter().position(|m| *m == c[2].to_ascii_lowercase()) else { return Ok(None) };
        let utc = js_date_utc(c[3].parse::<f64>().unwrap_or(f64::NAN), month as f64, c[1].parse::<f64>().unwrap_or(f64::NAN), h - 5.0, mi - 30.0);
        return Ok(Some(utc));
    }
    Ok(Some(iso_parse(s)?))
}

/// `parseBluedartDate`.
fn parse_bd(date: Option<&Value>, time: Option<&Value>) -> CResult<Option<String>> {
    match parse_bd_ms(date, time)? {
        Some(ms) => Ok(Some(js_iso(ID, ms)?)),
        None => Ok(None),
    }
}

/// `mapBluedartStatus`.
fn map_status(status_type: Option<&str>, status: Option<&str>) -> &'static str {
    let ty = status_type.unwrap_or("").to_uppercase();
    let text = status.unwrap_or("").to_lowercase();
    let has = |w: &str| text.contains(w);
    if ty == "RT" || has_word(&text, "rto") || has("return to origin") || has("return to shipper") || has("returned") {
        return "rto";
    }
    if ty == "DL" || has_word(&text, "delivered") {
        return if has("not delivered") || has("undelivered") { "in_transit" } else { "delivered" };
    }
    if has("cancel") {
        return "cancelled";
    }
    if has("out for delivery") {
        return "out_for_delivery";
    }
    if ["shipment data received", "manifest", "awb generated", "waybill generated"].iter().any(|w| has(w)) {
        return "created";
    }
    if ty == "PU" || has("picked up") || has("pickup done") || has("pickup completed") {
        return "picked_up";
    }
    "in_transit"
}

/// `addressLines(line1, line2)`.
fn address_lines(line1: Option<&Value>, line2: Option<&Value>) -> CResult<[String; 3]> {
    let mut parts = Vec::new();
    for v in [line1, line2] {
        if truthy(v) {
            parts.push(js_string(v)?);
        }
    }
    let joined = parts.join(", ");
    // `.split(/\s+/)`
    let mut words: Vec<String> = vec![String::new()];
    let mut in_ws = false;
    for c in joined.chars() {
        if js_ws(c) {
            if !in_ws {
                words.push(String::new());
                in_ws = true;
            }
        } else {
            in_ws = false;
            if let Some(w) = words.last_mut() {
                w.push(c);
            }
        }
    }
    let mut lines: Vec<String> = vec![String::new()];
    for word in &words {
        let current = lines.last().cloned().unwrap_or_default();
        let next = if current.is_empty() { word.clone() } else { format!("{current} {word}") };
        if next.encode_utf16().count() <= 30 {
            if let Some(l) = lines.last_mut() {
                *l = next;
            }
        } else if lines.len() < 3 {
            lines.push(js_slice16(word, 30)?);
        }
    }
    let g = |i: usize| lines.get(i).cloned().unwrap_or_default();
    Ok([g(0), g(1), g(2)])
}

/// `pickupSlot(now)`: the slot's day (UTC midnight of the India day, the next one after 14:00).
fn pickup_slot(now: i64) -> i64 {
    let ist = now + 19_800_000;
    let day = ist.div_euclid(86_400_000) * 86_400_000;
    let hours = (ist - day) / 3_600_000;
    day + if hours >= 14 { 86_400_000 } else { 0 }
}

/// `Math.round(paise) / 100` as JSON.
fn rupees(paise: f64) -> CResult<Value> {
    js_num_value(js_round(paise) / 100.0)
}

/// `address.match(/.{1,30}(\s|$)/g)?.map(l => l.trim())` (UTF-16 units, `.` skips line ends).
fn pickup_lines(address: &str) -> CResult<Vec<String>> {
    let u: Vec<u16> = address.encode_utf16().collect();
    let term = |c: u16| matches!(c, 0x0A | 0x0D | 0x2028 | 0x2029);
    let ws = |c: u16| char::from_u32(u32::from(c)).is_some_and(js_ws);
    let mut out = Vec::new();
    let mut pos = 0;
    'outer: while pos < u.len() {
        for s in pos..u.len() {
            let mut run = 0;
            while run < 30 && s + run < u.len() && !term(u[s + run]) {
                run += 1;
            }
            for k in (1..=run).rev() {
                let e = s + k;
                let end = if e == u.len() {
                    Some(e)
                } else if ws(u[e]) {
                    Some(e + 1)
                } else {
                    None
                };
                if let Some(end) = end {
                    let piece = String::from_utf16(&u[s..end]).map_err(|_| port("pickup address line cuts a character"))?;
                    out.push(js_trim(&piece).to_string());
                    pos = end;
                    continue 'outer;
                }
            }
        }
        break;
    }
    Ok(out)
}

/// `decodePrintContent`.
fn decode_print_content(content: Option<&Value>) -> CResult<Option<Vec<u8>>> {
    if !truthy(content) {
        return Ok(None);
    }
    match content {
        Some(Value::Array(a)) => {
            if a.is_empty() {
                return Ok(None);
            }
            let mut out = Vec::with_capacity(a.len());
            for x in a {
                let n = js_number(Some(x))?;
                out.push(if n.is_finite() { n.trunc().rem_euclid(256.0) as u8 } else { 0 });
            }
            Ok(Some(out))
        }
        Some(Value::String(s)) => {
            let b = strict_b64(ID, s)?;
            Ok((!b.is_empty()).then_some(b))
        }
        Some(Value::Object(_)) => Err(port("AWBPrintContent is an object")),
        _ => Err(thrown(ID, "Buffer.from of a number")),
    }
}

// ---- Gateway ------------------------------------------------------------------------------------

fn tokens() -> &'static Mutex<HashMap<String, (String, f64)>> {
    static T: OnceLock<Mutex<HashMap<String, (String, f64)>>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(HashMap::new()))
}

/// A JWT's `exp` in ms.
fn jwt_expiry(token: &str) -> Option<f64> {
    let payload = token.split('.').nth(1).filter(|p| !p.is_empty())?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    let v: Value = serde_json::from_str(&String::from_utf8_lossy(&bytes)).ok()?;
    match v.get("exp") {
        Some(Value::Number(n)) => n.as_f64().map(|e| e * 1000.0),
        _ => None,
    }
}

fn with_status(kind: Kind, message: impl Into<String>, status: u16) -> CourierErr {
    CourierErr::Courier { kind, provider: ID.to_string(), message: message.into(), status: Some(status), detail: None, reason: None }
}

fn rejected(message: impl Into<String>) -> CourierErr {
    CourierErr::courier(Kind::Rejected, ID, message)
}

/// `raw`: transport failures as CourierErrors, never with the URL.
async fn raw(req: reqwest::RequestBuilder, timeout_ms: u64) -> CResult<reqwest::Response> {
    mark_sent();
    match req.timeout(std::time::Duration::from_millis(timeout_ms)).send().await {
        Ok(r) => Ok(r),
        Err(e) if e.is_timeout() => Err(CourierErr::courier(Kind::Timeout, ID, format!("Blue Dart did not answer within {timeout_ms}ms."))),
        Err(_) => Err(CourierErr::courier(Kind::Unavailable, ID, "Could not reach Blue Dart.")),
    }
}

/// `res.text()`.
async fn text_of(res: reqwest::Response) -> CResult<String> {
    let b = res.bytes().await.map_err(|_| thrown(ID, "the answer body could not be read"))?;
    let t = String::from_utf8_lossy(&b);
    Ok(t.strip_prefix('\u{feff}').unwrap_or(&t).to_string())
}

impl BlueDart {
    fn profile(&self) -> Value {
        json!({ "LoginID": self.login_id, "LicenceKey": self.licence_key, "Api_type": "S" })
    }

    async fn token(&self) -> CResult<String> {
        if let Some((t, exp)) = tokens().lock().ok().and_then(|m| m.get(&self.token_key).cloned()) {
            if exp - TOKEN_MARGIN_MS > now_f() {
                return Ok(t);
            }
        }
        let req = request(Method::GET, &format!("{}{P_TOKEN}", self.base))
            .header("ClientID", &self.client_id)
            .header("clientSecret", &self.client_secret)
            .header("Accept", "application/json");
        let res = raw(req, TIMEOUT_MS).await?;
        let status = res.status().as_u16();
        if matches!(status, 400 | 401 | 403) {
            return Err(with_status(Kind::Auth, "Blue Dart rejected the Client ID or secret.", status));
        }
        if !(200..300).contains(&status) {
            return Err(with_status(Kind::Unavailable, format!("Blue Dart returned HTTP {status}."), status));
        }
        let text = text_of(res).await?;
        let token = match serde_json::from_str::<Value>(&text) {
            Ok(Value::String(s)) => s,
            Ok(Value::Null) => return Err(thrown(ID, "reading JWTToken of null")),
            Ok(Value::Object(m)) => match m.get("JWTToken") {
                None | Some(Value::Null) => String::new(),
                Some(Value::String(s)) => s.clone(),
                Some(v) if !truthy(Some(v)) => String::new(),
                Some(_) => return Err(thrown(ID, "JWTToken is not text")),
            },
            Ok(_) => String::new(),
            Err(_) => js_trim(&text).to_string(),
        };
        if token.is_empty() {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "Blue Dart returned no token."));
        }
        let exp = jwt_expiry(&token).unwrap_or_else(|| now_f() + TOKEN_FALLBACK_MS);
        if let Ok(mut m) = tokens().lock() {
            m.insert(self.token_key.clone(), (token.clone(), exp));
        }
        Ok(token)
    }

    /// `gateway.call`: one authenticated call; a 401/403 drops the token and asks once more.
    async fn call(&self, path: &str, method: Method, body: Option<&Value>, timeout_ms: u64) -> CResult<Value> {
        let text_body = match body {
            Some(b) => Some(js_json(b)?),
            None => None,
        };
        let url = format!("{}{path}", self.base);
        let mut retried = false;
        loop {
            let token = self.token().await?;
            let mut req = request(method.clone(), &url).header("JWTToken", token).header("Content-Type", "application/json").header("Accept", "application/json");
            if let Some(t) = &text_body {
                req = req.body(t.clone());
            }
            let res = raw(req, timeout_ms).await?;
            let status = res.status().as_u16();
            if (status == 401 || status == 403) && !retried {
                if let Ok(mut m) = tokens().lock() {
                    m.remove(&self.token_key);
                }
                retried = true;
                continue;
            }
            if status == 401 || status == 403 {
                return Err(with_status(Kind::Auth, "Blue Dart rejected the credentials.", status));
            }
            if status == 429 {
                return Err(with_status(Kind::RateLimited, "Blue Dart is rate limiting us.", 429));
            }
            let ok = (200..300).contains(&status);
            let text = text_of(res).await?;
            let parsed = if text.is_empty() { Ok(json!({})) } else { serde_json::from_str::<Value>(&text) };
            let body = match parsed {
                Ok(v) => v,
                Err(_) => {
                    if !ok {
                        return Err(with_status(Kind::Unavailable, format!("Blue Dart returned HTTP {status}."), status));
                    }
                    let head = js_slice16(&text, 120)?;
                    return Err(CourierErr::courier(Kind::BadResponse, ID, format!("Blue Dart returned a non-JSON body ({head}).")));
                }
            };
            if !ok {
                let reason = error_text(Some(&body))?;
                if let (true, Some(r)) = (status < 500, reason) {
                    return Err(rejected(r));
                }
                return Err(with_status(Kind::Unavailable, format!("Blue Dart returned HTTP {status}."), status));
            }
            return Ok(body);
        }
    }

    /// `pincode(pin)`: the PIN's service flags, or None.
    async fn pincode(&self, pin: Option<&Value>) -> CResult<Option<Value>> {
        let mut b = Map::new();
        js_put(&mut b, "pinCode", pin);
        b.insert("profile".into(), self.profile());
        let body = match self.call(P_PINCODE, Method::POST, Some(&Value::Object(b)), TIMEOUT_MS).await {
            Ok(v) => Some(v),
            Err(CourierErr::Courier { kind: Kind::Rejected, .. }) => None,
            Err(e) => return Err(e),
        };
        let result = unwrap(body.as_ref(), "GetServicesforPincodeResult");
        if !truthy(result) || error_value(result)?.is_some() {
            return Ok(None);
        }
        if !(truthy(js_oprop(result, "AreaCode")) || truthy(js_oprop(result, "ServiceCenterCode"))) {
            return Ok(None);
        }
        Ok(result.cloned())
    }

    async fn transit_inner(&self, origin: Option<&Value>, dest: Option<&Value>, now: i64) -> CResult<Option<i64>> {
        let mut b = Map::new();
        js_put(&mut b, "ppinCode", origin);
        js_put(&mut b, "pPinCodeTo", dest);
        b.insert("pProductCode".into(), json!(self.product_code));
        b.insert("pSubProductCode".into(), json!("P"));
        b.insert("pPudate".into(), json!(bd_date(pickup_slot(now) as f64)));
        b.insert("pPickupTime".into(), json!("16:00"));
        b.insert("profile".into(), self.profile());
        let body = self.call(P_TRANSIT, Method::POST, Some(&Value::Object(b)), TIMEOUT_MS).await?;
        let result = unwrap(Some(&body), "GetDomesticTransitTimeForPinCodeandProductResult");
        if !truthy(result) || error_value(result)?.is_some() {
            return Ok(None);
        }
        let date = js_coalesce(js_oprop(result, "ExpectedDateDelivery"), js_oprop(result, "ExpectedDatePOD"));
        let Some(at) = parse_bd_ms(date, None)? else { return Ok(None) };
        js_iso(ID, at)?;
        let days = ((at.trunc() - now as f64) / 86_400_000.0).ceil();
        Ok((days >= 1.0 && days < 60.0).then_some(days as i64))
    }

    /// `transitDays`: never throws in TS (`catch { return null }`).
    async fn transit_days(&self, origin: Option<&Value>, dest: Option<&Value>) -> CResult<Option<i64>> {
        Ok(swallow(self.transit_inner(origin, dest, now_ms()).await)?.flatten())
    }

    async fn serviceability_inner(&self, q: &Value) -> CResult<Value> {
        let dest = js_prop(Some(q), "destinationPincode")?;
        let pin = self.pincode(dest).await?;
        let p = pin.as_ref();
        let get = |k: &str| js_oprop(p, k);
        let flags: Vec<&Value> = ["ApexInbound", "eTailPrePaidAirInbound", "eTailCODAirInbound", "eTailPrePaidGroundInbound", "eTailCODGroundInbound", "GroundInbound"]
            .iter()
            .filter_map(|k| get(k))
            .collect();
        let serviceable = pin.is_some() && (flags.is_empty() || flags.iter().any(|f| is_yes(Some(f))));
        if pin.is_none() || !serviceable {
            return Ok(json!({
                "provider": ID, "serviceable": false, "codAvailable": false, "prepaidAvailable": false,
                "minTransitDays": null, "maxTransitDays": null, "reason": NOT_SERVED,
            }));
        }
        let origin = js_prop(Some(q), "originPincode")?;
        let days = self.transit_days(origin, dest).await?;
        let cod = ["eTailCODAirInbound", "eTailCODGroundInbound"].iter().any(|k| is_yes(get(k)));
        let prepaid = flags.is_empty() || ["ApexInbound", "eTailPrePaidAirInbound", "eTailPrePaidGroundInbound"].iter().any(|k| is_yes(get(k)));
        Ok(json!({
            "provider": ID, "serviceable": true, "codAvailable": cod, "prepaidAvailable": prepaid,
            "minTransitDays": days, "maxTransitDays": days, "reason": null,
        }))
    }

    /// `buildWaybillPayload` (+ `waybillRequest`).
    fn waybill_payload(&self, input: &Value, now: i64) -> CResult<Value> {
        let order_number = js_string(js_prop(Some(input), "orderNumber")?)?;
        let credit_reference = js_slice16(&format!("{order_number}-{}", base36(now)), 20)?;
        let service_id = js_prop(Some(input), "serviceId")?;
        let product_code = if truthy(service_id) { service_id.cloned().unwrap_or(Value::Null) } else { json!(self.product_code) };

        let cod = js_prop(Some(input), "paymentMode")? == Some(&json!("cod"));
        let to_v = js_prop(Some(input), "to")?;
        let to = address_lines(js_prop(to_v, "line1")?, js_prop(to_v, "line2")?)?;
        let from_v = js_prop(Some(input), "from")?;
        let from = address_lines(js_prop(from_v, "line1")?, js_prop(from_v, "line2")?)?;
        let slot = pickup_slot(now);

        let name = |a: Option<&Value>, n: usize| -> CResult<String> { js_slice16(need_str(ID, js_prop(a, "name")?, "name", true)?, n) };
        let line3 = |l: &str, a: Option<&Value>| -> CResult<String> {
            if !l.is_empty() {
                Ok(l.to_string())
            } else {
                js_slice16(need_str(ID, js_prop(a, "city")?, "city", true)?, 30)
            }
        };
        let phone = |a: Option<&Value>| -> CResult<String> { Ok(digits10(need_str(ID, js_prop(a, "phone")?, "phone", false)?)) };

        let mut consignee = Map::new();
        let to_name = name(to_v, 30)?;
        consignee.insert("ConsigneeName".into(), json!(to_name));
        consignee.insert("ConsigneeAttention".into(), json!(to_name));
        consignee.insert("ConsigneeAddress1".into(), json!(to[0]));
        consignee.insert("ConsigneeAddress2".into(), json!(to[1]));
        consignee.insert("ConsigneeAddress3".into(), json!(line3(&to[2], to_v)?));
        js_put(&mut consignee, "ConsigneePincode", js_prop(to_v, "pincode")?);
        consignee.insert("ConsigneeMobile".into(), json!(phone(to_v)?));
        consignee.insert("ConsigneeTelephone".into(), json!(""));
        consignee.insert("ConsigneeEmailID".into(), json!(""));

        let from_name = name(from_v, 30)?;
        let from3 = line3(&from[2], from_v)?;
        let from_pin = js_prop(from_v, "pincode")?;
        let from_phone = phone(from_v)?;
        let mut shipper = Map::new();
        shipper.insert("CustomerCode".into(), json!(self.customer_code));
        shipper.insert("OriginArea".into(), json!(self.origin_area));
        shipper.insert("CustomerName".into(), json!(from_name));
        shipper.insert("Sender".into(), json!(from_name));
        shipper.insert("CustomerAddress1".into(), json!(from[0]));
        shipper.insert("CustomerAddress2".into(), json!(from[1]));
        shipper.insert("CustomerAddress3".into(), json!(from3));
        js_put(&mut shipper, "CustomerPincode", from_pin);
        shipper.insert("CustomerMobile".into(), json!(from_phone));
        shipper.insert("CustomerTelephone".into(), json!(""));
        shipper.insert("CustomerEmailID".into(), json!(""));
        shipper.insert("IsToPayCustomer".into(), json!(false));
        shipper.insert("VendorCode".into(), json!(""));

        let mut ret = Map::new();
        ret.insert("ReturnAddress1".into(), json!(from[0]));
        ret.insert("ReturnAddress2".into(), json!(from[1]));
        ret.insert("ReturnAddress3".into(), json!(from3));
        js_put(&mut ret, "ReturnPincode", from_pin);
        ret.insert("ReturnMobile".into(), json!(from_phone));
        ret.insert("ReturnContact".into(), json!(name(from_v, 20)?));
        ret.insert("ReturnTelephone".into(), json!(""));
        ret.insert("ReturnEmailID".into(), json!(""));
        ret.insert("ManifestNumber".into(), json!(""));

        let lines = match js_prop(Some(input), "lines")? {
            Some(Value::Array(a)) => a,
            None | Some(Value::Null) => return Err(thrown(ID, "reading 0 of lines")),
            Some(_) => return Err(port("lines is not a list")),
        };
        let title_of = |i: usize, default: &str| -> CResult<String> {
            match js_oprop(lines.get(i), "title") {
                None | Some(Value::Null) => js_slice16(default, 30),
                Some(Value::String(s)) => js_slice16(s, 30),
                Some(Value::Array(_)) => Err(port("a line title is a list")),
                Some(_) => Err(thrown(ID, "title.slice is not a function")),
            }
        };
        let mut items = Vec::new();
        for (i, l) in lines.iter().take(10).enumerate() {
            let mut it = Map::new();
            it.insert("ItemID".into(), json!((i + 1).to_string()));
            it.insert("ItemName".into(), json!(js_slice16(need_str(ID, js_prop(Some(l), "title")?, "title", true)?, 50)?));
            let value = js_number(js_prop(Some(l), "unitPricePaise")?)? * js_number(js_prop(Some(l), "quantity")?)?;
            it.insert("ItemValue".into(), rupees(value)?);
            js_put(&mut it, "Itemquantity", js_prop(Some(l), "quantity")?);
            items.push(Value::Object(it));
        }

        let mut services = Map::new();
        services.insert("ProductCode".into(), product_code);
        services.insert("ProductType".into(), json!(1));
        services.insert("SubProductCode".into(), json!(if cod { "C" } else { "P" }));
        services.insert("PieceCount".into(), json!(1));
        let weight = js_number(js_prop(Some(input), "weightGrams")?)?;
        services.insert("ActualWeight".into(), js_num_value(js_max(0.05, js_round(weight) / 1000.0))?);
        services.insert("DeclaredValue".into(), rupees(js_number(js_prop(Some(input), "valuePaise")?)?)?);
        services.insert("CollectableAmount".into(), if cod { rupees(js_number(js_prop(Some(input), "codAmountPaise")?)?)? } else { json!(0) });
        services.insert("CreditReferenceNo".into(), json!(credit_reference));
        services.insert(
            "Commodity".into(),
            json!({ "CommodityDetail1": title_of(0, "Goods")?, "CommodityDetail2": title_of(1, "")?, "CommodityDetail3": title_of(2, "")? }),
        );
        services.insert("Dimensions".into(), json!([]));
        services.insert("itemdtl".into(), Value::Array(items));
        services.insert("PickupDate".into(), json!(bd_date(slot as f64)));
        services.insert("PickupTime".into(), json!("1600"));
        services.insert("RegisterPickup".into(), json!(self.register_pickup));
        services.insert("PDFOutputNotRequired".into(), json!(false));
        services.insert("SpecialInstruction".into(), json!(""));
        services.insert("PackType".into(), json!(""));
        services.insert("noOfDCGiven".into(), json!(0));

        let mut req = Map::new();
        req.insert("Consignee".into(), Value::Object(consignee));
        req.insert("Shipper".into(), Value::Object(shipper));
        req.insert("Returnadds".into(), Value::Object(ret));
        req.insert("Services".into(), Value::Object(services));
        Ok(json!({ "Request": Value::Object(req), "Profile": self.profile() }))
    }

    async fn create_inner(&self, input: &Value) -> CResult<Value> {
        let payload = self.waybill_payload(input, now_ms())?;
        let body = match self.call(P_WAYBILL, Method::POST, Some(&payload), BOOKING_TIMEOUT_MS).await {
            Ok(v) => v,
            Err(CourierErr::Courier { kind: Kind::Rejected, message, .. }) => {
                let hint = if message.to_ascii_lowercase().contains("area") { AREA_HINT } else { "" };
                return Err(rejected(format!("Blue Dart rejected the shipment: {message}{hint}")));
            }
            Err(e) => return Err(e),
        };
        let result = unwrap(Some(&body), "GenerateWayBillResult");
        if let Some(r) = error_text(result)? {
            return Err(rejected(format!("Blue Dart rejected the shipment: {r}")));
        }
        let waybill = match js_oprop(result, "AWBNo") {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => js_trim(s).to_string(),
            Some(_) => return Err(thrown(ID, "AWBNo.trim is not a function")),
        };
        if waybill.is_empty() {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "Blue Dart returned no waybill."));
        }
        let label = decode_print_content(js_oprop(result, "AWBPrintContent"))?;
        let mut out = Map::new();
        out.insert("waybill".into(), json!(waybill));
        out.insert("providerRef".into(), json!(waybill));
        if let Some(l) = label {
            out.insert("labelDocument".into(), label_document(&l));
        }
        Ok(Value::Object(out))
    }

    async fn cancel_inner(&self, waybill: &str) -> CResult<()> {
        let body = self.call(P_CANCEL, Method::POST, Some(&json!({ "Request": { "AWBNo": waybill }, "Profile": self.profile() })), TIMEOUT_MS).await?;
        if let Some(r) = error_text(unwrap(Some(&body), "CancelWaybillResult"))? {
            return Err(rejected(format!("Blue Dart could not cancel: {r}")));
        }
        Ok(())
    }

    async fn pickup_inner(&self, input: &Value) -> CResult<Value> {
        let address = self.pickup_address.as_deref().map(js_trim).filter(|a| !a.is_empty());
        let phone = self.pickup_phone.as_deref().map(digits10).filter(|p| !p.is_empty());
        let (Some(address), Some(phone)) = (address, phone) else {
            return Err(rejected("Add the pickup address and phone in Apps → Blue Dart → Connect → Advanced to schedule a pickup."));
        };
        let date = need_str(ID, js_prop(Some(input), "date")?, "date", false)?;
        let mut nums = Vec::new();
        for p in date.split('-') {
            nums.push(js_str_to_number(p)?);
        }
        let y = nums.first().copied().unwrap_or(1970.0);
        let m = nums.get(1).copied().unwrap_or(1.0);
        let d = nums.get(2).copied().unwrap_or(1.0);
        let day = js_date_utc(y, m - 1.0, d, 0.0, 0.0);
        let mut lines = pickup_lines(address)?;
        if lines.is_empty() {
            lines = vec![address.to_string()];
        }
        let g = |i: usize| lines.get(i).cloned().unwrap_or_default();
        let loc = js_slice16(need_str(ID, js_prop(Some(input), "pickupLocationName")?, "pickupLocationName", true)?, 30)?;
        let count = js_prop(Some(input), "expectedPackageCount")?;
        let weight = js_num_value(js_max(0.5, js_number(count)? * 0.5))?;
        let mut r = Map::new();
        r.insert("AreaCode".into(), json!(self.origin_area));
        r.insert("CustomerCode".into(), json!(self.customer_code));
        r.insert("CustomerName".into(), json!(loc));
        r.insert("ContactPersonName".into(), json!(loc));
        r.insert("CustomerAddress1".into(), json!(g(0)));
        r.insert("CustomerAddress2".into(), json!(g(1)));
        r.insert("CustomerAddress3".into(), json!(g(2)));
        r.insert("CustomerPincode".into(), json!(self.origin_pincode));
        r.insert("CustomerTelephoneNumber".into(), json!(""));
        r.insert("MobileTelNo".into(), json!(phone));
        r.insert("EmailID".into(), json!(""));
        js_put(&mut r, "NumberofPieces", count);
        r.insert("WeightofShipment".into(), weight.clone());
        r.insert("VolumeWeight".into(), weight);
        r.insert("ShipmentPickupDate".into(), json!(bd_date(day)));
        js_put(&mut r, "ShipmentPickupTime", js_prop(Some(input), "timeFrom")?);
        let close = json!("18:00");
        js_put(&mut r, "OfficeCloseTime", js_coalesce(js_prop(Some(input), "timeTo")?, Some(&close)));
        r.insert("ProductCode".into(), json!(self.product_code));
        r.insert("SubProducts".into(), json!(["E-Tail"]));
        r.insert("DoxNDox".into(), json!("2"));
        r.insert("PackType".into(), json!(""));
        r.insert("RouteCode".into(), json!(""));
        r.insert("AWBNo".into(), json!([]));
        r.insert("ReferenceNo".into(), json!(""));
        r.insert("Remarks".into(), json!(""));
        r.insert("IsForcePickup".into(), json!(false));
        r.insert("IsReversePickup".into(), json!(false));
        r.insert("isToPayShipper".into(), json!(false));
        r.insert("CISDDN".into(), json!(false));
        let body = self.call(P_PICKUP, Method::POST, Some(&json!({ "request": Value::Object(r), "profile": self.profile() })), TIMEOUT_MS).await?;
        let result = unwrap(Some(&body), "RegisterPickupResult");
        if let Some(reason) = error_text(result)? {
            return Err(rejected(format!("Blue Dart refused the pickup: {reason}")));
        }
        let token = js_oprop(result, "TokenNumber");
        if !truthy(token) {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "Blue Dart did not return a pickup token."));
        }
        Ok(json!({ "providerPickupId": js_string(token)? }))
    }

    async fn track_inner(&self, waybill: &str) -> CResult<Value> {
        let q = form_query(&[
            ("handler", "tnt".into()),
            ("action", "custawbquery".into()),
            ("loginid", self.login_id.clone()),
            ("awb", "awb".into()),
            ("numbers", waybill.to_string()),
            ("format", "json".into()),
            ("lickey", self.licence_key.clone()),
            ("verno", "1".into()),
            ("scan", "1".into()),
        ]);
        let data = self.call(&format!("{P_TRACKING}?{q}"), Method::GET, None, TIMEOUT_MS).await?;
        let list = js_oprop(js_prop(Some(&data), "ShipmentData")?, "Shipment");
        let shipment = match list {
            Some(Value::Array(a)) => a.first(),
            other => other,
        };
        if !truthy(shipment) {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "Blue Dart has no record of this waybill."));
        }
        let scans = js_oprop(shipment, "Scans");
        let raw_scans: Vec<Option<&Value>> = match scans {
            Some(Value::Array(a)) => {
                let mut v = Vec::new();
                for s in a {
                    v.push(js_prop(Some(s), "ScanDetail")?);
                }
                v
            }
            other => match js_oprop(other, "ScanDetail") {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::Array(a)) => a.iter().map(Some).collect(),
                Some(_) => return Err(thrown(ID, "ScanDetail.filter is not a function")),
            },
        };
        let mut events: Vec<(String, Value)> = Vec::new();
        for d in raw_scans.into_iter().filter(|d| truthy(*d)) {
            let at = parse_bd(js_oprop(d, "ScanDate"), js_oprop(d, "ScanTime"))?.unwrap_or_else(|| EPOCH.to_string());
            let scan = str_or_nullish(ID, js_oprop(d, "Scan"), "Scan")?;
            let status = map_status(str_or_nullish(ID, js_oprop(d, "ScanType"), "ScanType")?, scan);
            let mut ev = Map::new();
            ev.insert("at".into(), json!(at));
            ev.insert("status".into(), json!(status));
            ev.insert("description".into(), json!(scan.unwrap_or("")));
            js_put(&mut ev, "location", js_oprop(d, "ScannedLocation"));
            events.push((at, Value::Object(ev)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let expected = match parse_bd_ms(js_oprop(shipment, "ExpectedDeliveryDate"), None)? {
            Some(ms) => {
                js_iso(ID, ms)?;
                Some(india_day(ID, ms.trunc())?)
            }
            None => None,
        };
        let mut out = Map::new();
        out.insert("waybill".into(), js_coalesce(js_oprop(shipment, "WaybillNo"), None).cloned().unwrap_or_else(|| json!(waybill)));
        let st = map_status(
            str_or_nullish(ID, js_oprop(shipment, "StatusType"), "StatusType")?,
            str_or_nullish(ID, js_oprop(shipment, "Status"), "Status")?,
        );
        out.insert("status".into(), json!(st));
        out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.1).collect()));
        out.insert(
            "trackingUrl".into(),
            json!(format!("https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo={}", super::courier_core::enc(waybill))),
        );
        if let Some(e) = expected {
            out.insert("expectedDate".into(), json!(e));
        }
        Ok(Value::Object(out))
    }

    async fn verify_inner(&self) -> CResult<Value> {
        match self.pincode(Some(&json!(self.origin_pincode))).await {
            Ok(Some(_)) => Ok(json!({ "ok": true, "message": format!("Connected to Blue Dart at {}.", self.base) })),
            Ok(None) => Ok(json!({ "ok": false, "message": format!("Blue Dart accepted the keys but does not know PIN {}.", self.origin_pincode) })),
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                "ok": false,
                "message": "Blue Dart rejected the keys. Check the Client ID and secret from the DHL developer portal (My Apps), and that the Test/Live switch matches where they were issued.",
            })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(e @ CourierErr::Port(_)) => Err(e),
        }
    }
}

impl Courier for BlueDart {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn has(&self, method: &str) -> bool {
        method == "schedulePickup"
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.serviceability_inner(q))
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create_inner(input))
    }
    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(self.cancel_inner(waybill))
    }
    fn schedule_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.pickup_inner(input))
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(self.track_inner(waybill))
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(self.verify_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(js_iso(ID, js_date_utc(2026.0, 8.0, 20.0, 14.0 - 5.0, 30.0 - 30.0)).unwrap(), "2026-09-20T09:00:00.000Z");
        assert_eq!(parse_bd(Some(&json!("20-Sep-2026")), Some(&json!("1430"))).unwrap().unwrap(), "2026-09-20T09:00:00.000Z");
        assert_eq!(parse_bd(Some(&json!("/Date(0)/")), None).unwrap().unwrap(), EPOCH);
        assert_eq!(js_date_utc(99.0, 0.0, 1.0, 0.0, 0.0), js_date_utc(1999.0, 0.0, 1.0, 0.0, 0.0));
        assert!(parse_bd(Some(&json!("soon")), None).is_err());
    }

    #[test]
    fn lines() {
        let a = address_lines(Some(&json!("12 Long Street Name Building Number Four")), Some(&json!("Sector 5"))).unwrap();
        assert_eq!(a[0], "12 Long Street Name Building");
        assert_eq!(pickup_lines("Plot 4, Udyog Vihar Phase 5, Gurugram Haryana").unwrap(), vec!["Plot 4, Udyog Vihar Phase 5,", "Gurugram Haryana"]);
        assert_eq!(map_status(Some("UD"), Some("Shipment Undelivered")), "in_transit");
        assert_eq!(map_status(None, Some("RTO initiated")), "rto");
        assert_eq!(base36(35), "z");
    }
}
