//! RapidShyp (packages/shipping-rapidshyp): `validateConfig`, serviceability (`checkServiceability`,
//! `quoteRate`, `quoteOptions`, with the same in-flight sharing of identical asks), tracking
//! (`track`), `cancel` (De-allocate Shipment then Cancel Order, `./cancel`), `cancelPushedOrder`,
//! `ndrAction`, `getLabel` (Label PDF read loosely, `./label`, asked again after 1.5 s and 3 s),
//! `schedulePickup` (`./pickup`), `createReturnPickup` and `verifyCredentials`.
//!
//! `createShipment` (`./booking`: the wrapper, or create_order + approve + Track Order lookups,
//! order-id suffixes, `./existing`, the weight check of `./weight`) is ported step for step; every
//! input field it reads after the first request is checked before it (`booking_precheck`), so an
//! input TS would read differently hands back while nothing is sent. RapidShyp has no `pushOrder`
//! in TS (8 Dec 2026). Not ported: anything about money. A label download refused with a 4xx hands
//! back: courier_core's refusal reader is private and `courier_fetch` gives text, not the bytes.
//!
//! Values are read the way TS reads them: a JS truthiness check where TS has one, `String(..)` /
//! template text as JS prints it, and a shape TS would throw a TypeError on hands back (`Port`).

use super::courier_core::{courier_fetch, courier_json, request, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS};
use super::courier_delhivery::{base_url_problem, courier_time_to_iso};
use chrono::{NaiveDate, Utc};
use regex::Regex;
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use tokio::sync::OnceCell;

const ID: &str = "rapidshyp";
const LABEL: &str = "RapidShyp";
const BASE_URL: &str = "https://api.rapidshyp.com";
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "tracking", "cancel", "ndr", "pickup", "reverse_pickup", "pickup_at_booking"];
/// `LABEL_RETRY_WAITS_MS`.
const LABEL_RETRY_WAITS_MS: [u64; 2] = [1500, 3000];

const SERVICEABILITY: &str = "/rapidshyp/apis/v1/serviceabilty_check";
const TRACK_ORDER: &str = "/rapidshyp/apis/v1/track_order";
const CANCEL_ORDER: &str = "/rapidshyp/apis/v1/cancel_order";
const DEALLOCATE: &str = "/rapidshyp/apis/v1/de_allocate_shipment";
const NDR_ACTION: &str = "/rapidshyp/apis/v1/ndr/action";
const SCHEDULE_PICKUP: &str = "/rapidshyp/apis/v1/schedule_pickup";
const GENERATE_LABEL: &str = "/rapidshyp/apis/v1/generate_label";
const CREATE_RETURN: &str = "/rapidshyp/apis/v1/create_return";
const RETURN_SCHEDULE: &str = "/rapidshyp/apis/v1/return_schedule_pickup";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[("apiKey", true), ("storeName", false), ("pickupAddressName", false), ("originPincode", false), ("baseUrl", false)],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

type Shared = Arc<OnceCell<CResult<Vec<Value>>>>;

struct Rapidshyp {
    /// Sent as given (TS does not trim it).
    api_key: String,
    store_name: String,
    pickup_address_name: String,
    origin_pincode: String,
    base: String,
    /// `inflight`: serviceability asks in flight, by request body; identical asks share one call.
    inflight: Mutex<HashMap<String, Shared>>,
}

// ---- JS semantics -------------------------------------------------------------------------------

fn js_trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

/// JavaScript's `\s`.
const JS_S: &str = r"[\t\n\x0B\x0C\r \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";
const JS_NOT_S: &str = r"[^\t\n\x0B\x0C\r \xA0\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";
/// JavaScript's `.` (no `s` flag).
const JS_DOT: &str = r"[^\n\r\x{2028}\x{2029}]";

/// A JS regex source in Rust syntax: `\s`, `\S` and `.` as JS reads them.
fn js_re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(&js_src(pat)).expect("rapidshyp regex"))
}

fn is_js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

fn port(why: &str) -> CourierErr {
    CourierErr::port(format!("rapidshyp: {why}"))
}

/// JS truthiness of a property (absent = undefined).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `x.prop` where TS writes `x.prop` (not `x?.prop`): a property of null is a TypeError.
fn field<'a>(v: &'a Value, k: &str) -> CResult<Option<&'a Value>> {
    if v.is_null() {
        return Err(port(&format!("read {k} of null")));
    }
    Ok(v.get(k))
}

/// A field TS reads as `string | null | undefined` and calls string methods on.
fn str_of(v: Option<&Value>) -> CResult<Option<&str>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(port("a value TS reads as text is not text")),
    }
}

/// `a ?? b` over two properties.
fn coalesce<'a>(o: &'a Value, a: &str, b: &str) -> Option<&'a Value> {
    match o.get(a) {
        Some(v) if !v.is_null() => Some(v),
        _ => o.get(b),
    }
}

/// `Number.prototype.toString`.
fn js_num_f(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if x == 0.0 {
        return "0".into();
    }
    let a = x.abs();
    if a >= 1e21 {
        return format!("{x:e}").replacen('e', "e+", 1);
    }
    if a < 1e-6 {
        return format!("{x:e}");
    }
    format!("{x}")
}

fn js_num_str(n: &serde_json::Number) -> String {
    const SAFE: u64 = 9_007_199_254_740_992;
    if let Some(i) = n.as_i64() {
        if i.unsigned_abs() <= SAFE {
            return i.to_string();
        }
    } else if let Some(u) = n.as_u64() {
        if u <= SAFE {
            return u.to_string();
        }
    }
    js_num_f(n.as_f64().unwrap_or(f64::NAN))
}

/// A number as JS holds it, for a JSON answer: integral values as integers, NaN as null.
fn js_num(x: f64) -> Value {
    if x.is_finite() && x.fract() == 0.0 && x.abs() < 9.0e15 {
        return Value::from(x as i64);
    }
    serde_json::Number::from_f64(x).map(Value::Number).unwrap_or(Value::Null)
}

/// `String(v)` (absent = undefined).
fn js_string(v: Option<&Value>) -> CResult<String> {
    Ok(match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => js_num_str(n),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(_)) => "[object Object]".into(),
        Some(Value::Array(_)) => return Err(port("a list where text was expected")),
    })
}

/// `v || fallback` in a template.
fn or_text(v: Option<&Value>, fallback: &str) -> CResult<String> {
    if truthy(v) {
        js_string(v)
    } else {
        Ok(fallback.to_string())
    }
}

/// `Math.round`.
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

/// `Math.max(a, b)` (NaN wins).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// `Number(s)` for a string.
fn str_to_num(s: &str) -> f64 {
    let t = js_trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let radix = |digits: &str, r: u32| -> f64 {
        if digits.is_empty() {
            return f64::NAN;
        }
        let mut acc = 0f64;
        for c in digits.chars() {
            match c.to_digit(r) {
                Some(d) => acc = acc * r as f64 + d as f64,
                None => return f64::NAN,
            }
        }
        acc
    };
    let lower = t.get(..2).map(str::to_ascii_lowercase);
    match lower.as_deref() {
        Some("0x") => return radix(&t[2..], 16),
        Some("0o") => return radix(&t[2..], 8),
        Some("0b") => return radix(&t[2..], 2),
        _ => {}
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    static DEC: OnceLock<Regex> = OnceLock::new();
    let dec = DEC.get_or_init(|| Regex::new(r"^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$").expect("dec"));
    if dec.is_match(t) {
        t.parse::<f64>().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

/// `Number(v)` (absent = undefined = NaN).
fn js_to_number(v: Option<&Value>) -> CResult<f64> {
    Ok(match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => str_to_num(s),
        Some(_) => return Err(port("Number() of a list or object")),
    })
}

/// An input number: `missing` when absent, `null` when null.
fn num_in(v: Option<&Value>, missing: f64, null: f64) -> CResult<f64> {
    match v {
        None => Ok(missing),
        Some(Value::Null) => Ok(null),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        Some(_) => Err(port("an input number is not a number")),
    }
}

/// `str.slice(0, n)` (UTF-16 units).
fn slice16(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return s.to_string();
    }
    String::from_utf16_lossy(&units[..n])
}

/// `Object.keys` order: array-index keys ascending, then the rest as inserted.
fn js_keys(m: &Map<String, Value>) -> Vec<&String> {
    let index = |k: &str| -> Option<u64> {
        if k == "0" {
            return Some(0);
        }
        if k.is_empty() || k.starts_with('0') || !k.bytes().all(|b| b.is_ascii_digit()) || k.len() > 10 {
            return None;
        }
        k.parse::<u64>().ok().filter(|n| *n < 4_294_967_295)
    };
    let mut idx: Vec<(u64, &String)> = m.keys().filter_map(|k| index(k).map(|n| (n, k))).collect();
    idx.sort_by_key(|x| x.0);
    let mut out: Vec<&String> = idx.into_iter().map(|x| x.1).collect();
    out.extend(m.keys().filter(|k| index(k).is_none()));
    out
}

/// `JSON.stringify`.
fn js_json(v: &Value) -> String {
    let mut out = String::new();
    write_json(v, &mut out);
    out
}

fn write_json(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            let s = js_num_str(n);
            out.push_str(if s == "NaN" || s.ends_with("Infinity") { "null" } else { &s });
        }
        Value::String(s) => out.push_str(&serde_json::to_string(s).unwrap_or_default()),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(x, out);
            }
            out.push(']');
        }
        Value::Object(m) => {
            out.push('{');
            for (i, k) in js_keys(m).into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).unwrap_or_default());
                out.push(':');
                write_json(&m[k.as_str()], out);
            }
            out.push('}');
        }
    }
}

/// `URLSearchParams` value encoding.
fn form_enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b' ' => out.push('+'),
            b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            _ if b.is_ascii_alphanumeric() => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// `new Date().toISOString()`.
fn now_iso() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

// ---- validateConfig -----------------------------------------------------------------------------

/// `isValidPincode`: spaces and hyphens dropped, then six digits not starting with 0.
fn valid_pincode(s: Option<&str>) -> bool {
    let Some(s) = s else { return false };
    let cleaned: String = s.chars().filter(|c| !is_js_space(*c) && *c != '-').collect();
    cleaned.len() == 6 && cleaned.bytes().all(|b| b.is_ascii_digit()) && !cleaned.starts_with('0')
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors = Vec::new();
    if t("apiKey").is_empty() {
        errors.push("API key is required".to_string());
    }
    if t("storeName").is_empty() {
        errors.push("store name is required".into());
    }
    if t("pickupAddressName").is_empty() {
        errors.push("pickup location nickname is required".into());
    }
    if !valid_pincode(s("originPincode").map(js_trim)) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["rapidshyp.com"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let base = Some(t("baseUrl")).filter(|b| !b.is_empty()).unwrap_or_else(|| BASE_URL.to_string());
    Ok(Box::new(Rapidshyp {
        api_key: s("apiKey").unwrap_or("").to_string(),
        store_name: t("storeName"),
        pickup_address_name: t("pickupAddressName"),
        origin_pincode: t("originPincode"),
        base: base.trim_end_matches('/').to_string(),
        inflight: Mutex::new(HashMap::new()),
    }))
}

// ---- Remarks (./remarks) ------------------------------------------------------------------------

/// `AWB_TAKEN`.
const AWB_TAKEN: &str = r"(?i)awb\s*(can\s*not|cannot|can't)\s*(be\s*)?assign|awb\s*(is\s*)?already\s*assigned";

/// `explainRapidshypRemark`.
fn explain(remark: Option<&str>) -> Option<&'static str> {
    static RES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    let text = js_trim(remark.unwrap_or(""));
    if text.is_empty() {
        return None;
    }
    let known = RES.get_or_init(|| {
        let list: [(&str, &'static str); 9] = [
            (r"(?i)invalid\s*store|store\s*name.*(invalid|not\s*found|not\s*exist|incorrect)", "RapidShyp didn't accept the Store name in Apps → RapidShyp → Connect. It is usually DEFAULT."),
            (
                r"(?i)(invalid|incorrect)\s*pickup|pickup\s*(address|location)?\s*(name\s*)?(is\s*)?(invalid|not\s*found|does\s*not\s*exist|not\s*exist)",
                "RapidShyp has no pickup location by the name in Apps → RapidShyp → Connect. Copy it exactly from RapidShyp's Pickup locations page.",
            ),
            (AWB_TAKEN, "RapidShyp already has a courier on this shipment, so it could not switch to another one. Cancel the shipment on RapidShyp, then book again here."),
            (r"(?i)order.*already\s*exist", "RapidShyp already has an order with this order number. Cancel or delete it on RapidShyp, then book again here."),
            (r"(?i)(insufficient|low)\s*(wallet\s*)?balance|recharge", "Your RapidShyp wallet does not have enough balance for this booking. Recharge it on RapidShyp, then book again."),
            (r"(?i)not\s*serviceable|non[-\s]?serviceable|no\s*courier", "This courier doesn't deliver to this PIN code through RapidShyp. Pick another courier."),
            (r"(?i)invalid\s*(pin\s*code|pincode)", "RapidShyp did not accept the PIN code. Check the delivery address on the order."),
            (r"(?i)(invalid|incorrect)\s*(phone|mobile|contact)", "RapidShyp did not accept the phone number. Check the 10-digit number on the delivery address."),
            (r"(?i)(invalid|incorrect)\s*(package\s*)?weight|weight\s*(is\s*)?(invalid|exceed|must|should)", "RapidShyp did not accept the parcel's weight. Check the weight entered for this parcel."),
        ];
        list.iter().map(|(p, m)| (Regex::new(&js_src(p)).expect("remark regex"), *m)).collect()
    });
    known.iter().find(|(re, _)| re.is_match(text)).map(|(_, m)| *m)
}

/// The Rust source of a JS regex (`\s`, `\S`, `.` as JS reads them), for regexes built in bulk.
fn js_src(pat: &str) -> String {
    let mut out = String::new();
    let mut chars = pat.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('s') => out.push_str(JS_S),
                Some('S') => out.push_str(JS_NOT_S),
                Some(n) => {
                    out.push('\\');
                    out.push(n);
                }
                None => out.push('\\'),
            },
            '.' => out.push_str(JS_DOT),
            _ => out.push(c),
        }
    }
    out
}

/// `rapidshypRefusal`.
fn refusal(fallback: &str, remark: Option<&str>) -> String {
    let raw = js_trim(remark.unwrap_or(""));
    if let Some(known) = explain(Some(raw)) {
        return format!("{known} ({raw})");
    }
    format!("{fallback}: {}", if raw.is_empty() { "no detail returned" } else { raw })
}

/// `explained`: a refusal whose remark we know, in the merchant's words.
fn explained(e: CourierErr) -> CourierErr {
    if let CourierErr::Courier { reason: Some(r), status, .. } = &e {
        if !r.is_empty() && explain(Some(r)).is_some() {
            return CourierErr::Courier {
                kind: Kind::Rejected,
                provider: ID.to_string(),
                message: refusal("", Some(r)),
                status: *status,
                detail: None,
                reason: Some(r.clone()),
            };
        }
    }
    e
}

fn rejected(message: String, reason: Option<String>) -> CourierErr {
    CourierErr::Courier { kind: Kind::Rejected, provider: ID.to_string(), message, status: None, detail: None, reason }
}

// ---- Status, dates (./status, ./edd, @commerce/dates) --------------------------------------------

/// `mapRapidshypStatus`.
fn map_status(code: Option<&str>, shipment_status: Option<&str>) -> &'static str {
    let c = code.unwrap_or("").to_uppercase();
    match c.as_str() {
        "DEL" => return "delivered",
        _ if c.starts_with("RTO") => return "rto",
        "CAN" => return "cancelled",
        "OFD" => return "out_for_delivery",
        "PUC" => return "picked_up",
        "SCB" | "PSH" | "OFP" | "PUE" | "PCN" => return "created",
        "SPD" | "INT" | "RAD" | "DED" | "UND" | "ONH" | "LST" | "DMG" | "MSR" | "DPO" => return "in_transit",
        _ => {}
    }
    let s = shipment_status.unwrap_or("").to_uppercase();
    static UNDELIVERED: OnceLock<Regex> = OnceLock::new();
    if js_re(&UNDELIVERED, r"UNDELIVERED|NOT[\s_]DELIVERED").is_match(&s) {
        return "in_transit";
    }
    if s.contains("DELIVERED") {
        return "delivered";
    }
    if s.contains("RTO") {
        return "rto";
    }
    if s.contains("CANCEL") {
        return "cancelled";
    }
    if s.contains("READY_TO_SHIP") || s.contains("ASSIGNED") || s.contains("MANIFEST") {
        return "created";
    }
    "in_transit"
}

/// India's calendar day now (`dayKey(new Date())`).
fn today_ist() -> NaiveDate {
    (Utc::now() + chrono::Duration::minutes(330)).date_naive()
}

/// `calendarDate` of `./edd`: `Date.UTC` reads years 0-99 as 1900-1999, so those never round-trip.
fn calendar_date(y: &str, m: &str, d: &str) -> Option<NaiveDate> {
    let y: i32 = y.parse().ok()?;
    if (0..=99).contains(&y) {
        return None;
    }
    NaiveDate::from_ymd_opt(y, m.parse().ok()?, d.parse().ok()?)
}

/// `eddDaysFromToday`.
fn edd_days(v: Option<&Value>) -> CResult<Option<i64>> {
    let s = js_trim(str_of(v)?.unwrap_or(""));
    static DMY: OnceLock<Regex> = OnceLock::new();
    static YMD: OnceLock<Regex> = OnceLock::new();
    let dmy = DMY.get_or_init(|| Regex::new(r"^([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]([0-9]{4})").expect("dmy"));
    let ymd = YMD.get_or_init(|| Regex::new(r"^([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})").expect("ymd"));
    // JS `\b` after the last digit: the next character is not an ASCII word character.
    let bounded = |c: &regex::Captures| s[c.get(0).map_or(0, |m| m.end())..].chars().next().map_or(true, |ch| !(ch.is_ascii_alphanumeric() || ch == '_'));
    let target = if let Some(c) = dmy.captures(s).filter(|c| bounded(c)) {
        calendar_date(&c[3], &c[2], &c[1])
    } else if let Some(c) = ymd.captures(s).filter(|c| bounded(c)) {
        calendar_date(&c[1], &c[2], &c[3])
    } else {
        None
    };
    let Some(target) = target else { return Ok(None) };
    let days = (target - today_ist()).num_days();
    Ok((days > 0).then_some(days))
}

/// `calendarDayOf(raw)` for a string.
fn calendar_day_of(raw: &str) -> CResult<Option<String>> {
    let s = js_trim(raw);
    static YMD: OnceLock<Regex> = OnceLock::new();
    static DMY: OnceLock<Regex> = OnceLock::new();
    static NAMED: OnceLock<Regex> = OnceLock::new();
    let ymd = YMD.get_or_init(|| Regex::new(r"^([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})(?:$|[ T][0-9])").expect("ymd"));
    let dmy = DMY.get_or_init(|| Regex::new(r"^([0-9]{1,2})[-/.]([0-9]{1,2})[-/.]([0-9]{4})(?:$|[ T][0-9])").expect("dmy"));
    let named = NAMED.get_or_init(|| Regex::new(r"(?i)(?:Z|[+-][0-9]{2}:?[0-9]{2})$").expect("named")).is_match(s);
    let y = ymd.captures(s);
    if y.is_some() && named {
        return match chrono::DateTime::parse_from_rfc3339(s) {
            Ok(d) if s.as_bytes().get(10) == Some(&b'T') => {
                let wall = d.with_timezone(&Utc) + chrono::Duration::minutes(330);
                Ok(Some(wall.format("%Y-%m-%d").to_string()))
            }
            _ => Err(port(&format!("a date JS may read differently: {s}"))),
        };
    }
    let parts = match (y, dmy.captures(s)) {
        (Some(c), _) => (c[1].to_string(), c[2].to_string(), c[3].to_string()),
        (None, Some(c)) => (c[3].to_string(), c[2].to_string(), c[1].to_string()),
        (None, None) => return Ok(None),
    };
    let day = format!("{}-{:0>2}-{:0>2}", parts.0, parts.1, parts.2);
    let ok = NaiveDate::parse_from_str(&day, "%Y-%m-%d").ok().filter(|d| d.format("%Y-%m-%d").to_string() == day);
    Ok(ok.map(|_| day))
}

// ---- Track Order answers (./track) ---------------------------------------------------------------

/// `data.records?.flatMap((r) => r.shipment_details ?? []) ?? []`.
fn details_of(data: &Value) -> CResult<Vec<&Value>> {
    let records = match field(data, "records")? {
        None | Some(Value::Null) => return Ok(vec![]),
        Some(Value::Array(a)) => a,
        Some(_) => return Err(port("records is not a list")),
    };
    let mut out = Vec::new();
    for r in records {
        match field(r, "shipment_details")? {
            None | Some(Value::Null) => {}
            Some(Value::Array(a)) => {
                for d in a {
                    if d.is_null() {
                        return Err(port("a null shipment detail"));
                    }
                    out.push(d);
                }
            }
            Some(other) => out.push(other),
        }
    }
    Ok(out)
}

/// `isGone`.
fn is_gone(d: &Value) -> CResult<bool> {
    if map_status(str_of(d.get("current_tracking_status_code"))?, str_of(d.get("shipment_status"))?) == "cancelled" {
        return Ok(true);
    }
    let part = |k: &str| match d.get(k) {
        None | Some(Value::Null) => Ok(String::new()),
        v => js_string(v),
    };
    static GONE: OnceLock<Regex> = OnceLock::new();
    Ok(js_re(&GONE, r"(?i)de-?\s*allocat|unassign").is_match(&format!("{} {}", part("shipment_status")?, part("current_tracking_status_desc")?)))
}

/// `d.awb?.trim()`.
fn awb_trimmed(d: &Value) -> CResult<Option<&str>> {
    Ok(str_of(d.get("awb"))?.map(js_trim))
}

/// `shipmentForAwb`.
fn shipment_for_awb<'a>(details: &[&'a Value], awb: &str, any_awb: bool) -> CResult<Option<&'a Value>> {
    let with_id: Vec<&Value> = details.iter().copied().filter(|d| truthy(d.get("shipment_id"))).collect();
    let mut exact = Vec::new();
    for d in &with_id {
        if awb_trimmed(d)? == Some(awb) {
            exact.push(*d);
        }
    }
    if !exact.is_empty() {
        for d in &exact {
            if !is_gone(d)? {
                return Ok(Some(*d));
            }
        }
        return Ok(Some(exact[0]));
    }
    let mut candidates = Vec::new();
    for d in &with_id {
        if !is_gone(d)? && (any_awb || awb_trimmed(d)?.map_or(true, str::is_empty)) {
            candidates.push(*d);
        }
    }
    Ok(if candidates.len() == 1 { Some(candidates[0]) } else { None })
}

fn no_record() -> CourierErr {
    CourierErr::Courier {
        kind: Kind::BadResponse,
        provider: ID.to_string(),
        message: "RapidShyp has no record of this AWB.".into(),
        status: None,
        detail: Some(json!({ "code": "no_record" })),
        reason: None,
    }
}

/// The first truthy value of `a || b || ..`, or "".
fn first_truthy(vals: &[Option<&Value>]) -> Value {
    vals.iter().find(|v| truthy(**v)).and_then(|v| v.cloned()).unwrap_or_else(|| json!(""))
}

/// `rapidshypTracking`.
fn tracking_of(waybill: &str, data: &Value) -> CResult<Value> {
    let details = details_of(data)?;
    let mut detail = None;
    for d in &details {
        if !d.is_object() {
            // `!d.awb` is true for a bare value: TS would read it as the detail.
            return Err(port("a shipment detail is not an object"));
        }
        let awb = d.get("awb");
        if !truthy(awb) || awb.and_then(Value::as_str) == Some(waybill) {
            detail = Some(*d);
            break;
        }
    }
    let Some(detail) = detail.filter(|_| truthy(data.get("success"))) else { return Err(no_record()) };
    let shipment_status = str_of(detail.get("shipment_status"))?;
    let status = map_status(str_of(detail.get("current_tracking_status_code"))?, shipment_status);
    let scans: &[Value] = match detail.get("track_scans") {
        None | Some(Value::Null) => &[],
        Some(Value::Array(a)) => a,
        Some(_) => return Err(port("track_scans is not a list")),
    };
    let mut events: Vec<(String, Value)> = Vec::new();
    for s in scans {
        if s.is_null() {
            return Err(port("a null scan"));
        }
        if !s.is_object() {
            continue;
        }
        let Some(at) = courier_time_to_iso(str_of(coalesce(s, "scan_datetime", "date"))?)? else { continue };
        let code_v = coalesce(s, "rapidshyp_status_code", "status_code");
        let code = str_of(code_v)?;
        let location = coalesce(s, "scan_location", "location");
        let mut ev = Map::new();
        ev.insert("at".into(), json!(at));
        ev.insert("status".into(), json!(map_status(code, shipment_status)));
        ev.insert("description".into(), first_truthy(&[s.get("scan"), s.get("status_description"), code_v]));
        if truthy(location) {
            ev.insert("location".into(), location.cloned().unwrap_or(Value::Null));
        }
        events.push((at, Value::Object(ev)));
    }
    if events.is_empty() {
        let at = courier_time_to_iso(str_of(detail.get("current_status_date"))?)?.unwrap_or_else(now_iso);
        let mut ev = Map::new();
        ev.insert("at".into(), json!(at));
        ev.insert("status".into(), json!(status));
        ev.insert("description".into(), first_truthy(&[detail.get("current_tracking_status_desc"), detail.get("shipment_status")]));
        events.push((at, Value::Object(ev)));
    }
    events.sort_by(|a, b| a.0.cmp(&b.0));
    let raw_edd = str_of(detail.get("current_courier_edd"))?;
    let expected = match courier_time_to_iso(raw_edd)? {
        Some(iso) => calendar_day_of(&iso)?,
        None => match raw_edd {
            Some(r) => calendar_day_of(r)?,
            None => None,
        },
    };
    let mut out = Map::new();
    out.insert("waybill".into(), json!(waybill));
    out.insert("status".into(), json!(status));
    out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.1).collect()));
    if let Some(d) = expected {
        out.insert("expectedDate".into(), json!(d));
    }
    Ok(Value::Object(out))
}

// ---- Label PDF answers (./label) -----------------------------------------------------------------

const URL_KEYS: &[&str] = &["labelURL", "label_url", "labelUrl", "url", "labelLink", "label_link"];
const INLINE_KEYS: &[&str] = &["label", "labelData", "label_data", "pdf", "base64", "labelPdf", "file"];
const REMARK_KEYS: &[&str] = &["labelRemarks", "label_remarks", "remarks", "remark", "message", "status"];

struct LabelRead {
    url: Option<String>,
    pdf: Option<Vec<u8>>,
    said: String,
}

fn is_link(v: Option<&Value>) -> bool {
    static LINK: OnceLock<Regex> = OnceLock::new();
    matches!(v, Some(Value::String(s)) if js_re(&LINK, r"(?i)^https?://\S+$").is_match(s))
}

/// `atob` (forgiving base64) into bytes.
fn atob(s: &str) -> Option<Vec<u8>> {
    let mut d = s;
    if d.len() % 4 == 0 {
        if let Some(x) = d.strip_suffix("==") {
            d = x;
        } else if let Some(x) = d.strip_suffix('=') {
            d = x;
        }
    }
    if d.len() % 4 == 1 {
        return None;
    }
    let val = |b: u8| -> Option<u32> {
        Some(match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a') as u32 + 26,
            b'0'..=b'9' => (b - b'0') as u32 + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    };
    let mut out = Vec::with_capacity(d.len() * 3 / 4);
    let (mut buf, mut bits) = (0u32, 0u32);
    for b in d.bytes() {
        buf = (buf << 6) | val(b)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// `inlinePdf`.
fn inline_pdf(v: Option<&Value>) -> Option<Vec<u8>> {
    let Some(Value::String(s)) = v else { return None };
    static PREFIX: OnceLock<Regex> = OnceLock::new();
    let rest = PREFIX.get_or_init(|| Regex::new(r"(?i)^data:application/pdf;base64,").expect("prefix")).replace(s, "");
    let b64: String = rest.chars().filter(|c| !is_js_space(*c)).collect();
    if !b64.starts_with("JVBERi") {
        return None;
    }
    atob(&b64)
}

/// `brief`.
fn brief(v: Option<&Value>) -> CResult<String> {
    let text = match v {
        Some(x @ (Value::Object(_) | Value::Array(_) | Value::Null)) => js_json(x),
        other => js_string(other)?,
    };
    static LINK: OnceLock<Regex> = OnceLock::new();
    Ok(slice16(&js_re(&LINK, r"(?i)https?://\S+").replace_all(&text, "<link>"), 80))
}

fn keys_text(m: &Map<String, Value>) -> String {
    let k: Vec<&str> = js_keys(m).into_iter().map(String::as_str).collect();
    if k.is_empty() {
        "none".into()
    } else {
        k.join(", ")
    }
}

/// `summary`.
fn label_summary(r: &Map<String, Value>, entries: &[&Map<String, Value>]) -> CResult<String> {
    let mut parts = vec![format!("status {}", brief(r.get("status"))?)];
    if r.get("remarks").is_some_and(|v| !v.is_null()) {
        parts.push(format!("\"{}\"", brief(r.get("remarks"))?));
    }
    if r.get("message").is_some_and(|v| !v.is_null()) {
        parts.push(format!("message \"{}\"", brief(r.get("message"))?));
    }
    let data = if entries.is_empty() {
        let ld = match r.get("labelData") {
            None | Some(Value::Null) => Value::Null,
            Some(v) => v.clone(),
        };
        format!("labelData {}, fields {}", brief(Some(&ld))?, keys_text(r))
    } else {
        let mut items = Vec::new();
        for e in entries {
            let remark = REMARK_KEYS.iter().map(|k| e.get(*k)).find(|v| v.is_some_and(|x| !x.is_null() && x.as_str() != Some("")));
            let mut bits = vec![format!("fields {}", keys_text(e))];
            for k in URL_KEYS {
                if e.contains_key(*k) && !is_link(e.get(*k)) {
                    bits.push(format!("{k} {}", serde_json::to_string(&brief(e.get(*k))?).unwrap_or_default()));
                }
            }
            if let Some(rm) = remark.filter(|v| truthy(*v)) {
                bits.push(format!("\"{}\"", brief(rm)?));
            }
            items.push(bits.join(" "));
        }
        format!("labelData: {}", items.join(" | "))
    };
    parts.push(data);
    Ok(slice16(&parts.join(", "), 400))
}

/// `readLabel`.
fn read_label(r: &Value) -> CResult<LabelRead> {
    let empty = Map::new();
    let answer = match r {
        Value::Null => &empty,
        Value::Object(m) => m,
        _ => return Err(port("Label PDF answered with a bare value")),
    };
    let raw = match answer.get("labelData") {
        Some(v @ (Value::Array(_) | Value::Object(_))) => Some(v),
        _ => answer.get("data"),
    };
    let entries: Vec<&Map<String, Value>> = match raw {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_object).collect(),
        Some(Value::Object(m)) => vec![m],
        _ => vec![],
    };
    let mut places = entries.clone();
    places.push(answer);
    for p in &places {
        if let Some(url) = URL_KEYS.iter().map(|k| p.get(*k)).find(|v| is_link(*v)).and_then(|v| v.and_then(Value::as_str)) {
            return Ok(LabelRead { url: Some(url.to_string()), pdf: None, said: String::new() });
        }
    }
    for p in &places {
        for k in INLINE_KEYS.iter().chain(URL_KEYS) {
            if let Some(pdf) = inline_pdf(p.get(*k)) {
                return Ok(LabelRead { url: None, pdf: Some(pdf), said: String::new() });
            }
        }
    }
    Ok(LabelRead { url: None, pdf: None, said: label_summary(answer, &entries)? })
}

/// `isPdf`.
fn is_pdf(b: &[u8]) -> bool {
    b.len() >= 4 && &b[..4] == b"%PDF"
}

// ---- Cancel (./cancel) ---------------------------------------------------------------------------

/// `ok` of `./cancel`.
fn status_ok(status: Option<&Value>) -> CResult<bool> {
    Ok(status == Some(&Value::Bool(true)) || js_string(status)?.to_uppercase() == "SUCCESS")
}

/// `remarkOf`.
fn remark_of(e: CourierErr) -> CResult<String> {
    match e {
        CourierErr::Courier { reason: Some(r), .. } if !r.is_empty() => Ok(r),
        CourierErr::Courier { message, .. } => Ok(message),
        CourierErr::Plain(m) => Ok(m),
        p @ CourierErr::Port(_) => Err(p),
    }
}

fn already_free(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    js_re(&RE, r"(?i)already\s*(de-?\s*allocated|unassigned|cancel)|not\s*(assigned|allocated)|no\s*awb|awb\s*not\s*(found|assigned)").is_match(s)
}

fn untracked(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    js_re(&RE, r"(?i)tracking data not found|found no shipment for awb|tracking service").is_match(s)
}

const ALREADY_CANCELLED_CHOICE: &str = "Already cancelled on the courier\u{2019}s app";

// ---- Package (./package, ./weight) ---------------------------------------------------------------

/// `packageDetails({ weightGrams })` (no box: the 10 cm cube).
fn package_details(weight_grams: f64) -> Value {
    json!({
        "packageLength": 10,
        "packageBreadth": 10,
        "packageHeight": 10,
        "packageWeight": js_num(js_max(js_round(weight_grams), 1.0)),
    })
}

/// `parcelItem`.
fn parcel_item(lines: Option<&Value>, reference: &str, parcel_grams: &Value) -> CResult<Value> {
    let lines: &[Value] = match lines {
        Some(Value::Array(a)) => a,
        _ => return Err(port("lines is not a list")),
    };
    let mut inside = Vec::new();
    let mut paise = 0f64;
    for l in lines {
        let title = match l.get("title") {
            Some(Value::String(s)) => s.as_str(),
            _ => return Err(port("a line has no title")),
        };
        let qty = match l.get("quantity") {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
            _ => return Err(port("a line has no quantity")),
        };
        let price = num_in(l.get("unitPricePaise"), f64::NAN, 0.0)?;
        inside.push(if qty > 1.0 { format!("{} x {title}", js_num_f(qty)) } else { title.to_string() });
        paise += js_round(price) * qty;
    }
    Ok(json!({
        "itemName": slice16(&format!("Order {reference}: {}", inside.join(", ")), 250),
        "sku": slice16(&format!("ORDER-{reference}"), 200),
        "units": 1,
        "unitPrice": js_num(paise / 100.0),
        "tax": 0,
        "productWeight": parcel_grams,
    }))
}

// ---- The provider --------------------------------------------------------------------------------

impl Rapidshyp {
    fn req(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        request(method, &format!("{}{path}", self.base))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("rapidshyp-token", self.api_key.as_str())
    }

    /// `postJson`.
    async fn post(&self, path: &str, body: &Value) -> CResult<Value> {
        let b = self.req(Method::POST, path).body(js_json(body));
        let r = courier_fetch(ID, b, TIMEOUT_MS).await.map_err(explained)?;
        courier_json(ID, &r.text)
    }

    /// `getJson`.
    async fn get(&self, path: &str) -> CResult<Value> {
        let r = courier_fetch(ID, self.req(Method::GET, path), TIMEOUT_MS).await.map_err(explained)?;
        courier_json(ID, &r.text)
    }

    /// The serviceability body of `serviceability(query)`.
    fn svc_body(origin: Option<&Value>, dest: Option<&Value>, weight_grams: f64, declared: f64, cod: bool, is_return: bool) -> Value {
        let mut b = Map::new();
        if let Some(o) = origin {
            b.insert("Pickup_pincode".into(), o.clone());
        }
        if let Some(d) = dest {
            b.insert("Delivery_pincode".into(), d.clone());
        }
        b.insert("cod".into(), json!(cod));
        b.insert("total_order_value".into(), js_num(js_round(declared)));
        b.insert("weight".into(), js_num(js_max(weight_grams / 1000.0, 0.01)));
        if is_return {
            b.insert("is_return".into(), json!(true));
        }
        Value::Object(b)
    }

    /// `serviceability`: identical asks in flight share one call, as TS's `inflight` map does.
    async fn serviceability(&self, body: Value) -> CResult<Vec<Value>> {
        let key = js_json(&body);
        let cell: Shared = {
            let mut m = self.inflight.lock().unwrap_or_else(PoisonError::into_inner);
            m.entry(key.clone()).or_insert_with(|| Arc::new(OnceCell::new())).clone()
        };
        let out = cell.get_or_init(|| async { self.serviceability_call(&body).await }).await.clone();
        {
            let mut m = self.inflight.lock().unwrap_or_else(PoisonError::into_inner);
            if m.get(&key).is_some_and(|c| Arc::ptr_eq(c, &cell)) {
                m.remove(&key);
            }
        }
        out
    }

    async fn serviceability_call(&self, body: &Value) -> CResult<Vec<Value>> {
        let data = self.post(SERVICEABILITY, body).await?;
        match field(&data, "serviceable_courier_list")? {
            None | Some(Value::Null) => Ok(vec![]),
            Some(Value::Array(a)) => {
                if a.iter().any(|c| !c.is_object()) {
                    return Err(port("a serviceable courier is not an object"));
                }
                Ok(a.clone())
            }
            Some(_) => Err(port("serviceable_courier_list is not a list")),
        }
    }

    /// `shipmentIdByAwb` / `shipmentIdByOrder`.
    async fn shipment_id_by(&self, body: Value, awb: &str, any_awb: bool) -> CResult<Option<String>> {
        let data = self.post(TRACK_ORDER, &body).await?;
        let details = details_of(&data)?;
        match shipment_for_awb(&details, awb, any_awb)? {
            Some(hit) if truthy(hit.get("shipment_id")) => Ok(Some(js_string(hit.get("shipment_id"))?)),
            _ => Ok(None),
        }
    }

    /// `askLabel`: posted; a 404/405 asks once more as a GET with the ids in the query.
    async fn ask_label(&self, ids: &[String]) -> CResult<LabelRead> {
        let result = match self.post(GENERATE_LABEL, &json!({ "shipmentId": ids })).await {
            Ok(v) => v,
            Err(CourierErr::Courier { status: Some(404 | 405), .. }) => {
                let q: Vec<String> = ids.iter().map(|id| format!("shipmentId={}", form_enc(id))).collect();
                self.get(&format!("{GENERATE_LABEL}?{}", q.join("&"))).await?
            }
            Err(e) => return Err(e),
        };
        read_label(&result)
    }

    /// `labelWithRetry`.
    async fn label_with_retry(&self, id: &str, said: &mut Vec<(String, String)>) -> CResult<Option<LabelRead>> {
        for attempt in 0..=LABEL_RETRY_WAITS_MS.len() {
            if attempt > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(LABEL_RETRY_WAITS_MS[attempt - 1])).await;
            }
            let read = self.ask_label(&[id.to_string()]).await?;
            if read.url.is_some() || read.pdf.is_some() {
                return Ok(Some(read));
            }
            // `Map.set`: an id already there keeps its place.
            match said.iter_mut().find(|(k, _)| k == id) {
                Some(slot) => slot.1 = read.said,
                None => said.push((id.to_string(), read.said)),
            }
        }
        Ok(None)
    }

    /// The label file behind a link: `courierFetch` with no headers, the body as bytes.
    async fn download(&self, url: &str, waybill: &str) -> CResult<Vec<u8>> {
        let sent = request(Method::GET, url).timeout(std::time::Duration::from_millis(TIMEOUT_MS)).send().await;
        let res = match sent {
            Ok(r) => r,
            Err(e) if e.is_timeout() => return Err(CourierErr::courier(Kind::Timeout, ID, format!("{ID} did not answer within {TIMEOUT_MS}ms."))),
            Err(_) => return Err(CourierErr::courier(Kind::Unavailable, ID, format!("Could not reach {ID}."))),
        };
        let status = res.status().as_u16();
        let with_status = |kind: Kind, message: String| CourierErr::Courier { kind, provider: ID.to_string(), message, status: Some(status), detail: None, reason: None };
        if status == 401 || status == 403 {
            return Err(with_status(Kind::Auth, format!("{ID} rejected the credentials.")));
        }
        if status == 429 {
            return Err(with_status(Kind::RateLimited, format!("{ID} is rate limiting us.")));
        }
        if !(200..300).contains(&status) {
            if status >= 500 {
                return Err(with_status(Kind::Unavailable, format!("{ID} returned HTTP {status}.")));
            }
            return Err(port("label download refused below 500: courierFetch's refusal reader is not shared"));
        }
        let body = res.bytes().await.map_err(|_| port("label body could not be read"))?;
        if !is_pdf(&body) {
            return Err(CourierErr::courier(Kind::BadResponse, ID, format!("RapidShyp's label for AWB {waybill} is not a PDF.")));
        }
        Ok(body.to_vec())
    }

    /// `cancelOrder`.
    async fn cancel_order(&self, order_id: &str) -> CResult<()> {
        let result = self.post(CANCEL_ORDER, &json!({ "orderId": order_id, "storeName": self.store_name })).await?;
        if !status_ok(field(&result, "status")?)? {
            let remarks = field(&result, "remarks")?;
            let reason = if truthy(remarks) { Some(js_string(remarks)?) } else { None };
            return Err(rejected(format!("RapidShyp did not cancel the order: {}", or_text(remarks, "no detail returned")?), reason));
        }
        Ok(())
    }

    /// The `try` of `deallocate`.
    async fn deallocate_try(&self, order_id: &str, awb: &str) -> CResult<Option<String>> {
        let Some(shipment_id) = self.shipment_id_by(json!({ "awb": awb }), awb, false).await? else {
            return Err(CourierErr::Plain(format!("Track Order found no shipment for AWB {awb}")));
        };
        let result = self.post(DEALLOCATE, &json!({ "orderId": order_id, "shipmentId": shipment_id })).await?;
        if status_ok(field(&result, "status")?)? {
            return Ok(None);
        }
        let remark = or_text(field(&result, "remarks")?, "no detail returned")?;
        Ok((!already_free(&remark)).then_some(remark))
    }

    /// `deallocate`: None when freed or already free, else what RapidShyp said.
    async fn deallocate(&self, order_id: &str, awb: &str) -> CResult<Option<String>> {
        match self.deallocate_try(order_id, awb).await {
            Ok(x) => Ok(x),
            Err(e) => {
                let remark = remark_of(e)?;
                Ok((!already_free(&remark)).then_some(remark))
            }
        }
    }

    /// `cancelRapidshypShipment`.
    async fn cancel_inner(&self, order_id: &str, cref: Option<&Value>) -> CResult<()> {
        let awb = match cref.and_then(|r| r.get("waybill")) {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => Some(js_trim(s)),
            Some(_) => return Err(port("the shipment's waybill is not text")),
        };
        let has_order_id = truthy(cref.and_then(|r| r.get("providerRef"))) && Some(order_id) != awb;
        let awb = match awb {
            Some(a) if !a.is_empty() && has_order_id => a,
            _ => return self.cancel_order(order_id).await,
        };
        let Some(not_freed) = self.deallocate(order_id, awb).await? else { return self.cancel_order(order_id).await };
        let Err(error) = self.cancel_order(order_id).await else { return Ok(()) };
        let cancel_said = remark_of(error)?;
        let advice = if untracked(&not_freed) || untracked(&cancel_said) {
            format!("If you already cancelled it in RapidShyp, choose \"{ALREADY_CANCELLED_CHOICE}\" in the cancel box. If not, deallocate it in the RapidShyp panel, then cancel again.")
        } else {
            "Deallocate it in the RapidShyp panel, then cancel again.".to_string()
        };
        Err(rejected(
            format!("RapidShyp could not free AWB {awb} ({not_freed}). {advice} RapidShyp's cancel said: {cancel_said}"),
            Some(format!("de_allocate_shipment: {not_freed}; cancel_order: {cancel_said}")),
        ))
    }

    async fn get_label_inner(&self, waybill: &str, cref: Option<&Value>) -> CResult<Vec<u8>> {
        let order_id = str_of(cref.and_then(|r| r.get("providerRef")))?.map(js_trim);
        let by_order = order_id.filter(|o| !o.is_empty() && *o != waybill);
        let mut failures: Vec<CourierErr> = Vec::new();
        let mut said: Vec<(String, String)> = Vec::new();
        // `.catch(noted)`: a branch api-rs does not have still hands the whole call back.
        fn noted<T>(r: CResult<Option<T>>, failures: &mut Vec<CourierErr>) -> CResult<Option<T>> {
            match r {
                Ok(x) => Ok(x),
                Err(p @ CourierErr::Port(_)) => Err(p),
                Err(e) => {
                    failures.push(e);
                    Ok(None)
                }
            }
        }
        let by_awb = noted(self.shipment_id_by(json!({ "awb": waybill }), waybill, false).await, &mut failures)?;
        let mut label = match &by_awb {
            Some(id) => noted(self.label_with_retry(id, &mut said).await, &mut failures)?,
            None => None,
        };
        let mut found = by_awb.is_some();
        if label.is_none() {
            if let Some(order) = by_order {
                let other = noted(self.shipment_id_by(json!({ "orderId": order }), waybill, true).await, &mut failures)?;
                if let Some(o) = &other {
                    if Some(o) != by_awb.as_ref() {
                        label = noted(self.label_with_retry(o, &mut said).await, &mut failures)?;
                    }
                }
                found = found || other.is_some();
            }
        }
        let Some(label) = label else {
            if let Some(f @ CourierErr::Courier { kind, .. }) = failures.first() {
                if !found && *kind != Kind::BadResponse {
                    return Err(f.clone());
                }
            }
            let panel = by_order.map(|o| format!(" Download it from the RapidShyp panel (order {o}) for now.")).unwrap_or_default();
            let answers: Vec<String> = said.iter().map(|(id, s)| format!("shipment {id}: {s}")).collect();
            let failed: Vec<String> = failures
                .iter()
                .filter_map(|f| match f {
                    CourierErr::Courier { message, reason, .. } => Some(match reason.as_deref().filter(|r| !r.is_empty()) {
                        Some(r) => format!("{message} ({r})"),
                        None => message.clone(),
                    }),
                    _ => None,
                })
                .collect();
            let all: Vec<String> = answers.iter().cloned().chain(failed).collect();
            let reason = Some(slice16(&all.join(" | "), 600)).filter(|r| !r.is_empty());
            let heard = if answers.is_empty() { String::new() } else { format!(" (RapidShyp said: {})", slice16(&answers.join(" | "), 300)) };
            let message = if found {
                format!("RapidShyp gave no label for AWB {waybill} yet{heard}.{panel}")
            } else {
                format!("RapidShyp did not find a shipment for AWB {waybill}.{panel}")
            };
            return Err(CourierErr::Courier { kind: Kind::BadResponse, provider: ID.to_string(), message, status: None, detail: None, reason });
        };
        if let Some(pdf) = label.pdf {
            return Ok(pdf);
        }
        self.download(label.url.as_deref().unwrap_or(""), waybill).await
    }

    async fn schedule_pickup_inner(&self, input: &Value) -> CResult<Value> {
        let parcels: &[Value] = match input.get("parcels") {
            None | Some(Value::Null) => &[],
            Some(Value::Array(a)) => a,
            Some(_) => return Err(port("parcels is not a list")),
        };
        let mut waybills = Vec::new();
        for p in parcels {
            match field(p, "waybill")? {
                Some(Value::String(w)) => waybills.push(w.as_str()),
                _ => return Err(port("a parcel's waybill is not text")),
            }
        }
        if waybills.is_empty() {
            return Err(rejected("Pick the parcels to be picked up.".into(), None));
        }
        let asked = |done: &[String]| if done.is_empty() { String::new() } else { format!(" RapidShyp did take the pickup for {}.", done.join(", ")) };
        let mut done: Vec<String> = Vec::new();
        let mut changes: Vec<Value> = Vec::new();
        for awb in waybills {
            let Some(shipment_id) = self.shipment_id_by(json!({ "awb": awb }), awb, false).await? else {
                return Err(rejected(format!("RapidShyp could not find the parcel with AWB {awb}, so its pickup was not asked.{}", asked(&done)), None));
            };
            let r = self.post(SCHEDULE_PICKUP, &json!({ "shipment_id": shipment_id, "awb": awb })).await?;
            let status = match r.get("status") {
                None | Some(Value::Null) => String::new(),
                v => js_string(v)?,
            };
            let taken = status.to_uppercase() == "SUCCESS";
            if !taken {
                let remark = str_of(r.get("remarks"))?.map(js_trim).filter(|x| !x.is_empty());
                let said = remark.map(|x| format!(": {x}")).unwrap_or_default();
                return Err(rejected(format!("RapidShyp did not take the pickup for AWB {awb}{said}.{}", asked(&done)), remark.map(str::to_string)));
            }
            let new_awb = match r.get("awb") {
                None | Some(Value::Null) => String::new(),
                v => js_trim(&js_string(v)?).to_string(),
            };
            let moved = (!new_awb.is_empty() && new_awb != awb).then_some(new_awb);
            if let Some(m) = &moved {
                changes.push(json!({ "from": awb, "to": m }));
            }
            done.push(moved.unwrap_or_else(|| awb.to_string()));
        }
        let mut out = Map::new();
        out.insert("providerPickupId".into(), json!(done.join(", ")));
        if !changes.is_empty() {
            out.insert("awbChanges".into(), Value::Array(changes));
        }
        Ok(Value::Object(out))
    }

    async fn create_return_inner(&self, input: &Value) -> CResult<Value> {
        let from = input.get("from").filter(|v| v.is_object()).ok_or_else(|| port("return has no from address"))?;
        let to = input.get("to").filter(|v| v.is_object()).ok_or_else(|| port("return has no to address"))?;
        // `weightGrams ?? 500` for serviceability; `Math.round(weightGrams)` for the package.
        let svc_weight = num_in(input.get("weightGrams"), 500.0, 500.0)?;
        let weight = num_in(input.get("weightGrams"), f64::NAN, 0.0)?;
        let value = num_in(input.get("valuePaise"), f64::NAN, 0.0)?;
        let couriers = self.serviceability(Self::svc_body(from.get("pincode"), to.get("pincode"), svc_weight, value / 100.0, false, true)).await?;
        let courier_code = couriers.first().and_then(|c| c.get("courier_code")).filter(|v| truthy(Some(*v))).cloned();
        let Some(courier_code) = courier_code else {
            return Err(rejected("No RapidShyp courier can collect this return on this route.".into(), None));
        };
        let reference = match input.get("reference") {
            Some(Value::String(s)) => s.as_str(),
            _ => return Err(port("return reference is not text")),
        };
        let mut pickup = Map::new();
        for (to_key, from_key) in [("pickup_customer_name", "name"), ("pickup_phone", "phone"), ("pickup_address", "line1")] {
            if let Some(v) = from.get(from_key) {
                pickup.insert(to_key.into(), v.clone());
            }
        }
        pickup.insert(
            "pickup_address_2".into(),
            match from.get("line2") {
                None | Some(Value::Null) => json!(""),
                Some(v) => v.clone(),
            },
        );
        if let Some(v) = from.get("pincode") {
            pickup.insert("pickup_pincode".into(), v.clone());
        }
        let package = package_details(weight);
        let mut body = Map::new();
        body.insert("orderId".into(), json!(reference));
        body.insert("orderDate".into(), json!(Utc::now().format("%Y-%m-%d").to_string()));
        body.insert("pickupLocation".into(), Value::Object(pickup));
        body.insert("storeName".into(), json!(self.store_name));
        body.insert("deliveryAddress_name".into(), json!(self.pickup_address_name));
        body.insert("orderItems".into(), json!([parcel_item(input.get("lines"), reference, &package["packageWeight"])?]));
        body.insert("packageDetails".into(), package);
        let order = self.post(CREATE_RETURN, &Value::Object(body)).await?;
        let first = match field(&order, "shipment")? {
            Some(Value::Array(a)) => a.first(),
            Some(Value::Object(m)) => m.get("0"),
            _ => None,
        };
        let shipment_id = first.filter(|v| !v.is_null()).and_then(|f| f.get("shipment_id")).filter(|v| truthy(Some(*v))).cloned();
        let Some(shipment_id) = shipment_id else {
            return Err(rejected(format!("RapidShyp rejected the return: {}", or_text(order.get("remark"), "no detail returned")?), None));
        };
        let scheduled = self.post(RETURN_SCHEDULE, &json!({ "shipment_id": shipment_id, "courier_code": courier_code })).await?;
        let awb = field(&scheduled, "awb")?;
        if !truthy(awb) {
            return Err(rejected(
                format!(
                    "RapidShyp created return shipment {} but did not assign a courier: {}",
                    js_string(Some(&shipment_id))?,
                    or_text(scheduled.get("remarks"), "no detail returned")?
                ),
                None,
            ));
        }
        Ok(json!({ "waybill": awb.cloned().unwrap_or(Value::Null), "providerRef": shipment_id }))
    }

    /// The rate query's serviceability body (`quoteRate` / `quoteOptions`).
    fn rate_body(q: &Value, declared: f64, cod: bool) -> CResult<Value> {
        let weight = num_in(q.get("weightGrams"), 500.0, 500.0)?;
        Ok(Self::svc_body(q.get("originPincode"), q.get("destinationPincode"), weight, declared, cod, false))
    }
}

// ---- Booking (./booking, ./existing, ./finish, ./weight, ./package, ./order-info, ./shipment-id,
// ./wallet, `courierOrderRef`) ------------------------------------------------------------------------

const CREATE_ORDER: &str = "/rapidshyp/apis/v1/create_order";
const WRAPPER: &str = "/rapidshyp/apis/v1/wrapper";
const ASSIGN_AWB: &str = "/rapidshyp/apis/v1/assign_awb";
const ORDER_UPDATE: &str = "/rapidshyp/apis/v1/order_update";
const APPROVE_ORDERS: &str = "/rapidshyp/apis/v1/approve_orders";
const GET_ORDERS_INFO: &str = "/rapidshyp/apis/v1/get_orders_info";
/// `MAX_ORDER_REF_TRIES`.
const MAX_ORDER_REF_TRIES: usize = 10;
/// `NO_BOX_CM`.
const NO_BOX_CM: f64 = 10.0;

/// `String(v)` for any JSON value (lists joined, objects as `[object Object]`).
fn js_text(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => js_num_str(n),
        Value::String(s) => s.clone(),
        Value::Object(_) => "[object Object]".into(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_text(x) }).collect::<Vec<_>>().join(","),
    }
}

/// A template of a value that may be absent (`undefined`).
fn js_text_opt(v: Option<&Value>) -> String {
    v.map(js_text).unwrap_or_else(|| "undefined".into())
}

/// `String(v ?? '')`.
fn text_or_empty(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(x) => js_text(x),
    }
}

/// `text` of `./order-info`: `v == null ? '' : String(v).trim()`.
fn info_text(v: Option<&Value>) -> String {
    js_trim(&text_or_empty(v)).to_string()
}

/// `v?.k` on any value.
fn prop<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    super::courier_core::js_oprop(v, k)
}

/// `a ?? b`.
fn qq<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if matches!(a, None | Some(Value::Null)) {
        b
    } else {
        a
    }
}

/// `error instanceof Error ? error.message : String(error)`; a branch api-rs does not read stays one.
fn err_msg(e: &CourierErr) -> CResult<String> {
    match e {
        CourierErr::Courier { message, .. } | CourierErr::Plain(message) => Ok(message.clone()),
        CourierErr::Port(_) => Err(e.clone()),
    }
}

fn nonempty(v: &Option<String>) -> bool {
    v.as_deref().is_some_and(|s| !s.is_empty())
}

/// `${id}` of an optional id.
fn u(v: &Option<String>) -> String {
    v.clone().unwrap_or_else(|| "undefined".into())
}

fn cancel_word(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    js_re(&RE, r"(?i)cancel").is_match(s)
}

/// `courierOrderRef(input, skip)`.
fn order_ref(input: &Value, skip: usize) -> CResult<String> {
    let used: Vec<&str> = match input.get("usedOrderRefs") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect(),
        Some(_) => return Err(port("usedOrderRefs is not a list")),
    };
    let start = match input.get("shipmentNumber") {
        None | Some(Value::Null) => 1.0,
        v => js_to_number(v)?.floor(),
    };
    let first = js_max(1.0, start);
    if !first.is_finite() || first > 9.0e15 {
        return Err(port("shipmentNumber is not a usable number"));
    }
    let on = js_text_opt(input.get("orderNumber"));
    let mut left = skip;
    let mut n = first;
    loop {
        let r = if n == 1.0 { on.clone() } else { format!("{on}-{}", js_num_f(n - 1.0)) };
        if !used.contains(&r.as_str()) {
            if left == 0 {
                return Ok(r);
            }
            left -= 1;
        }
        n += 1.0;
    }
}

/// `packageDetails(input)`: (length, breadth, height, weight).
fn package_of(input: &Value) -> CResult<(f64, f64, f64, f64)> {
    let side = |v: Option<&Value>| -> CResult<f64> {
        match v {
            None | Some(Value::Null) => Ok(NO_BOX_CM),
            Some(Value::Number(n)) => {
                let c = n.as_f64().unwrap_or(f64::NAN);
                Ok(if c > 0.0 { js_round(c * 100.0) / 100.0 } else { NO_BOX_CM })
            }
            Some(_) => Err(port("a box side is not a number")),
        }
    };
    let bx = match input.get("dimensionsCm") {
        None | Some(Value::Null) => None,
        Some(v @ Value::Object(_)) => Some(v),
        Some(_) => return Err(port("dimensionsCm is not an object")),
    };
    let l = side(bx.and_then(|b| b.get("length")))?;
    let b = side(bx.and_then(|b| b.get("width")))?;
    let h = side(bx.and_then(|b| b.get("height")))?;
    let w = js_max(js_round(num_in(input.get("weightGrams"), f64::NAN, 0.0)?), 1.0);
    Ok((l, b, h, w))
}

fn package_value(p: (f64, f64, f64, f64)) -> Value {
    json!({ "packageLength": js_num(p.0), "packageBreadth": js_num(p.1), "packageHeight": js_num(p.2), "packageWeight": js_num(p.3) })
}

fn lines_of(input: &Value) -> CResult<&[Value]> {
    match input.get("lines") {
        Some(Value::Array(a)) => Ok(a),
        _ => Err(port("lines is not a list")),
    }
}

fn line_qty(l: &Value) -> CResult<f64> {
    match field(l, "quantity")? {
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        _ => Err(port("a line's quantity is not a number")),
    }
}

/// `orderAmounts(input)`, in its key order.
fn order_amounts(input: &Value) -> CResult<Vec<(&'static str, Value)>> {
    let mut items = 0f64;
    for l in lines_of(input)? {
        let price = num_in(field(l, "unitPricePaise")?, f64::NAN, 0.0)?;
        items += js_round(price) * line_qty(l)?;
    }
    let rupees = |p: f64| js_num(js_round(p) / 100.0);
    let value = js_max(js_round(num_in(input.get("valuePaise"), f64::NAN, 0.0)?), 0.0);
    let mut out = vec![
        ("shippingCharges", rupees(js_max(value - items, 0.0))),
        ("totalDiscount", rupees(js_max(items - value, 0.0))),
        ("codCharges", json!(0)),
        ("prepaidAmount", json!(0)),
    ];
    if input.get("paymentMode") != Some(&json!("cod")) {
        return Ok(out);
    }
    let collect = js_max(js_round(num_in(input.get("codAmountPaise"), f64::NAN, 0.0)?), 0.0);
    out[2].1 = rupees(js_max(collect - value, 0.0));
    out[3].1 = rupees(js_max(value - collect, 0.0));
    Ok(out)
}

/// `isDuplicateOrderRemark`.
fn is_duplicate_remark(remark: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    js_re(&RE, r"(?i)order.*already\s*(exist|used|taken|present)|duplicate\s*order|order\s*id.*(duplicate|cancel)").is_match(remark)
}

/// `skuOf`.
fn sku_of(l: &Value) -> CResult<Option<String>> {
    let sku = js_trim(str_of(field(l, "sku")?)?.unwrap_or("")).to_string();
    let n = sku.encode_utf16().count();
    Ok((3..=200).contains(&n).then_some(sku))
}

/// `itemWeights`.
fn item_weights(lines: &[Value], parcel: f64) -> CResult<Vec<f64>> {
    let mut units = Vec::new();
    let mut uw = Vec::new();
    for l in lines {
        units.push(js_max(line_qty(l)?, 1.0));
        uw.push(num_in(field(l, "unitWeightGrams")?, 0.0, 0.0)?);
    }
    let (mut known_units, mut known_grams) = (0f64, 0f64);
    for i in 0..lines.len() {
        if uw[i] > 0.0 {
            known_units += units[i];
            known_grams += units[i] * uw[i];
        }
    }
    let stand_in = if known_units != 0.0 && !known_units.is_nan() { known_grams / known_units } else { 1.0 };
    let own: Vec<f64> = uw.iter().map(|w| if *w > 0.0 { *w } else { stand_in }).collect();
    let total = (0..lines.len()).fold(0f64, |n, i| n + units[i] * own[i]);
    let exact: Vec<f64> = own.iter().map(|w| (parcel * w) / total).collect();
    let mut grams: Vec<f64> = exact.iter().map(|w| js_max(w.floor(), 1.0)).collect();
    let mut left = parcel - (0..lines.len()).fold(0f64, |n, i| n + units[i] * grams[i]);
    let lost: Vec<f64> = (0..lines.len()).map(|i| exact[i] - grams[i]).collect();
    if lost.iter().any(|x| x.is_nan()) {
        return Err(port("item weights sort on NaN"));
    }
    let mut order: Vec<usize> = (0..lines.len()).collect();
    order.sort_by(|a, b| lost[*b].partial_cmp(&lost[*a]).unwrap_or(std::cmp::Ordering::Equal));
    for i in order {
        if units[i] > left {
            continue;
        }
        grams[i] += 1.0;
        left -= units[i];
    }
    Ok(grams)
}

/// `expectedGrams`.
fn expected_grams(input: &Value) -> CResult<f64> {
    let p = package_of(input)?;
    let volume = ((p.0 * p.1 * p.2) / 5.0).ceil();
    Ok(js_max(p.3, volume))
}

fn is_heavy(grams: f64, expected: f64) -> bool {
    grams > js_max((expected / 500.0).ceil() * 500.0, expected * 1.1)
}

#[derive(Clone)]
enum Weight {
    Unknown,
    Ok,
    Heavy(f64),
    Unclear(String),
}

/// `readWeight`.
fn read_weight(raw: Option<&Value>, input: &Value) -> CResult<Weight> {
    let said = match raw {
        Some(Value::Number(n)) => js_trim(&js_num_str(n)).to_string(),
        Some(Value::String(s)) => js_trim(s).to_string(),
        _ => String::new(),
    };
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(&format!(r"^([0-9][0-9,]*(?:\.[0-9]+)?){JS_S}*([kK][gG][sS]?|[gG][mM][sS]?|[gG][rR][aA][mM][sS]?|[gG])?\.?$")).expect("weight regex")
    });
    let caps = re.captures(&said);
    let value = caps.as_ref().map_or(f64::NAN, |c| str_to_num(&c[1].replace(',', "")));
    if !value.is_finite() || value <= 0.0 {
        return Ok(Weight::Unknown);
    }
    let unit = caps.as_ref().and_then(|c| c.get(2)).map(|m| m.as_str().to_ascii_lowercase());
    let expected = expected_grams(input)?;
    let grams = if unit.as_deref().is_some_and(|x| x.starts_with('k')) { value * 1000.0 } else { value };
    if is_heavy(grams, expected) {
        return Ok(Weight::Heavy(grams));
    }
    let maybe_kilograms = unit.is_none() && value < 100.0 && value < expected / 5.0;
    if maybe_kilograms && is_heavy(value * 1000.0, expected) {
        return Ok(Weight::Unclear(said));
    }
    Ok(Weight::Ok)
}

/// `kg` of `./weight`.
fn kg_text(grams: f64) -> String {
    format!("{} kg", js_num_f(js_round(grams / 10.0) / 100.0))
}

fn sent_kg(input: &Value) -> CResult<String> {
    Ok(kg_text(num_in(input.get("weightGrams"), f64::NAN, 0.0)?))
}

/// `unclearNote`.
fn unclear_note(said: &str, input: &Value, reference: &str) -> CResult<String> {
    Ok(format!(
        "RapidShyp shows the weight of order {reference} as \"{said}\" and does not say if that is grams or kilograms. We sent {}. Check the weight in RapidShyp.",
        sent_kg(input)?
    ))
}

/// `bookedWeightNote`.
fn booked_weight_note(raw: Option<&Value>, input: &Value, reference: &str, earlier: Option<String>) -> CResult<Option<String>> {
    Ok(match read_weight(raw, input)? {
        Weight::Unknown => earlier,
        Weight::Unclear(said) => Some(unclear_note(&said, input, reference)?),
        Weight::Ok => None,
        Weight::Heavy(g) => Some(format!(
            "RapidShyp booked {} instead of {} for order {reference}, so it may charge more. Correct the product weights in RapidShyp > Settings > Product, and ask RapidShyp to correct this shipment.",
            kg_text(g),
            sent_kg(input)?
        )),
    })
}

/// `productWeights`.
fn product_weights(input: &Value) -> CResult<String> {
    let lines = lines_of(input)?;
    let grams = item_weights(lines, package_of(input)?.3)?;
    let mut each = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        let title = js_text_opt(field(l, "title")?);
        let sku = sku_of(l)?.map(|s| format!(" (SKU {s})")).unwrap_or_default();
        each.push(format!("{title}{sku}: {} g", grams.get(i).map_or_else(|| "undefined".to_string(), |g| js_num_f(*g))));
    }
    let more = each.len() as i64 - 5;
    let head = each.iter().take(5).cloned().collect::<Vec<_>>().join(", ");
    Ok(if more > 0 { format!("{head} and {more} more") } else { head })
}

/// `cancelItThere`.
fn cancel_it_there(reference: &str) -> String {
    format!("Cancel order {reference} in RapidShyp: it was there before this booking, so we left it.")
}

// ---- ./wallet ---------------------------------------------------------------------------------------

fn wallet_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    js_re(&RE, r"(?i)(insufficient|low|not\s*enough)\s*(wallet\s*)?balance|recharge|wallet")
}

fn allocation_failed_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    js_re(&RE, r"(?i)awb\s*allocation\s*failed")
}

/// `rupees` of `./wallet`: ₹50.41, ₹500.
fn wallet_rupees(paise: f64) -> CResult<String> {
    let r = paise / 100.0;
    if r.is_finite() && r.fract() == 0.0 {
        return Ok(format!("₹{}", js_num_f(r)));
    }
    let fixed = if r < 0.0 { format!("-{}", super::courier_core::js_to_fixed2(-r)?) } else { super::courier_core::js_to_fixed2(r)? };
    Ok(format!("₹{fixed}"))
}

/// `walletBalanceIn`.
fn wallet_balance_in(remark: &str) -> CResult<Option<f64>> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(&format!(r"(?i)balance[^0-9₹-]{{0,30}}(?:₹|rs\.?|inr)?{JS_S}*(-?[0-9]+(?:\.[0-9]+)?)")).expect("balance regex"));
    let Some(c) = re.captures(remark) else { return Ok(None) };
    // `{0,30}` counts UTF-16 units in JS.
    if remark.chars().any(|ch| ch as u32 > 0xFFFF) {
        return Err(port("a wallet remark with characters outside the BMP"));
    }
    let value: f64 = c[1].parse().unwrap_or(f64::NAN);
    Ok(value.is_finite().then(|| js_round(value * 100.0)))
}

/// `mentionsWallet`.
fn mentions_wallet(remark: Option<&str>) -> bool {
    let r = remark.unwrap_or("");
    wallet_re().is_match(r) || allocation_failed_re().is_match(r)
}

/// `walletAdvice`.
fn wallet_advice(remark: Option<&str>, need_paise: Option<f64>) -> CResult<Option<String>> {
    let text = js_trim(remark.unwrap_or(""));
    let need = match need_paise {
        Some(n) if n > 0.0 => Some(wallet_rupees(n)?),
        _ => None,
    };
    if wallet_re().is_match(text) {
        let has = wallet_balance_in(text)?;
        if let (Some(h), Some(n)) = (has, &need) {
            return Ok(Some(format!("RapidShyp wallet has {}, this shipment needs about {n}. Recharge the wallet in RapidShyp, then book again.", wallet_rupees(h)?)));
        }
        if let Some(n) = &need {
            return Ok(Some(format!("RapidShyp wallet is too low: this shipment needs about {n}. Recharge the wallet in RapidShyp, then book again.")));
        }
        return Ok(Some("RapidShyp wallet is too low for this shipment. Recharge the wallet in RapidShyp, then book again.".into()));
    }
    if allocation_failed_re().is_match(text) {
        let below = need.map(|n| format!(" about {n}")).unwrap_or_else(|| " the shipment price".into());
        return Ok(Some(format!(
            "RapidShyp could not get a tracking number from this courier. Book it with another courier, or ask RapidShyp why. A wallet below{below} can also cause this."
        )));
    }
    Ok(None)
}

fn awb_taken(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(&js_src(AWB_TAKEN)).expect("awb taken")).is_match(s)
}

/// `ownName`: the rate row's name without "(RapidShyp)".
fn own_name(label: Option<&Value>) -> CResult<Option<String>> {
    let Some(l) = str_of(label)? else { return Ok(None) };
    static RE: OnceLock<Regex> = OnceLock::new();
    let cut = js_re(&RE, r"(?i)\s*\(rapidshyp\)\s*$").replace(l, "");
    let t = js_trim(&cut).to_string();
    Ok((!t.is_empty()).then_some(t))
}

/// `courierName`.
fn courier_name_of(input: &Value) -> CResult<String> {
    if let Some(n) = own_name(input.get("serviceLabel"))? {
        return Ok(n);
    }
    let sid = input.get("serviceId");
    Ok(if truthy(sid) { format!("the courier you picked (RapidShyp code {})", js_text_opt(sid)) } else { "a courier".into() })
}

fn quoted_price(input: &Value) -> CResult<Option<f64>> {
    match input.get("quotedPricePaise") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => Ok(n.as_f64()),
        Some(_) => Err(port("quotedPricePaise is not a number")),
    }
}

/// `orderRefused`.
fn order_refused(fallback: &str, remarks: Option<&str>) -> CourierErr {
    rejected(refusal(fallback, remarks), remarks.map(js_trim).filter(|r| !r.is_empty()).map(str::to_string))
}

/// `createdShipmentId`.
fn created_shipment_id(r: &Value) -> Option<String> {
    let sh = prop(Some(r), "shipment");
    let first = match sh {
        Some(Value::Array(a)) => a.first(),
        v if truthy(v) => v,
        _ => None,
    };
    let id = qq(qq(qq(prop(first, "shipmentId"), prop(first, "shipment_id")), prop(Some(r), "shipmentId")), prop(Some(r), "shipment_id"));
    match id {
        None | Some(Value::Null) => None,
        Some(v) => Some(js_text(v)).filter(|s| !s.is_empty()),
    }
}

/// `anyShipmentId`.
fn any_shipment_id(v: &Value, depth: u32) -> Option<String> {
    if depth > 4 {
        return None;
    }
    match v {
        Value::Array(a) => a.iter().find_map(|x| any_shipment_id(x, depth + 1)),
        Value::Object(m) => {
            for k in ["shipment_id", "shipmentId"] {
                match m.get(k) {
                    Some(Value::String(s)) if !s.is_empty() => return Some(s.clone()),
                    Some(Value::Number(n)) => return Some(js_num_str(n)),
                    _ => {}
                }
            }
            js_keys(m).into_iter().find_map(|k| any_shipment_id(&m[k.as_str()], depth + 1))
        }
        _ => None,
    }
}

/// `createAnswer`.
fn create_answer(r: &Value) -> CResult<String> {
    let remark = text_or_empty(qq(prop(Some(r), "remarks"), prop(Some(r), "status")));
    let Value::Object(m) = r else { return Err(port("create_order answered with no object")) };
    let keys = js_keys(m).into_iter().map(String::as_str).collect::<Vec<_>>().join(", ");
    let keys = if keys.is_empty() { "none".to_string() } else { keys };
    let shipment = super::courier_core::js_slice16(&js_json(qq(m.get("shipment"), None).unwrap_or(&Value::Null)), 80)?;
    Ok(format!("\"{remark}\", fields {keys}, shipment {shipment}"))
}

/// `pickupTaken`.
fn pickup_taken(r: Option<&Value>) -> bool {
    text_or_empty(prop(r, "status")).to_uppercase() == "SUCCESS"
}

/// `pickupMovedAwb`.
fn pickup_moved_awb(r: Option<&Value>, asked: &str) -> Option<String> {
    let awb = js_trim(&text_or_empty(prop(r, "awb"))).to_string();
    (pickup_taken(r) && !awb.is_empty() && awb != asked).then_some(awb)
}

fn https_link(s: &str) -> bool {
    s.len() >= 8 && s.as_bytes()[..8].eq_ignore_ascii_case(b"https://")
}

/// `readOrderInfo`.
fn read_order_info(r: &Value, shipment_id: Option<&str>) -> CResult<Found> {
    let data = prop(Some(r), "data");
    let inner = match data {
        Some(Value::Array(a)) => a.first(),
        other => other,
    };
    let has_lines = |o: Option<&Value>| truthy(qq(prop(o, "shipment_lines"), prop(o, "shipmentLines")));
    let empty = Value::Object(Map::new());
    let chosen = if !has_lines(Some(r)) && truthy(inner) { inner.unwrap_or(r) } else { r };
    let body = if chosen.is_null() { &empty } else { chosen };
    let order_status = Some(info_text(qq(prop(Some(body), "order_status"), prop(Some(body), "orderStatus")))).filter(|s| !s.is_empty());
    let line_id = |l: &Value| info_text(qq(prop(Some(l), "shipment_id"), prop(Some(l), "shipmentId")));
    let lines: Vec<&Value> = match qq(prop(Some(body), "shipment_lines"), prop(Some(body), "shipmentLines")) {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.iter().filter(|l| !line_id(l).is_empty()).collect(),
        Some(_) => return Err(port("shipment_lines is not a list")),
    };
    let line_cancelled =
        |l: &Value| cancel_word(&info_text(qq(qq(prop(Some(l), "shipment_status"), prop(Some(l), "shipmentStatus")), prop(Some(l), "status"))));
    let asked = shipment_id.filter(|s| !s.is_empty()).and_then(|s| lines.iter().copied().find(|l| line_id(l) == s));
    let hit = asked.or_else(|| lines.iter().copied().find(|l| !line_cancelled(l))).or_else(|| lines.first().copied());
    let order_cancelled = order_status.as_deref().is_some_and(cancel_word);
    let Some(hit) = hit else {
        let status = info_text(qq(prop(Some(body), "status"), prop(Some(r), "status")));
        let remark = info_text(qq(qq(qq(prop(Some(body), "remark"), prop(Some(body), "remarks")), prop(Some(r), "remark")), prop(Some(r), "remarks")));
        let said = format!("{status} \"{remark}\", order_status {}, no shipment lines", order_status.as_deref().unwrap_or("none"));
        return Ok(Found { id: None, said, order_status, cancelled: order_cancelled, ..Found::default() });
    };
    let h = Some(hit);
    let awb = info_text(qq(prop(h, "awb"), prop(h, "awb_number")));
    let courier = info_text(qq(qq(qq(prop(h, "courier_name"), prop(h, "courierName")), prop(h, "parent_courier_name")), prop(h, "parentCourierName")));
    let applied = qq(prop(h, "applied_weight"), prop(h, "appliedWeight")).filter(|v| !v.is_null()).cloned();
    Ok(Found {
        id: Some(line_id(hit)),
        said: String::new(),
        awb: (!awb.is_empty()).then_some(awb),
        courier_name: (!courier.is_empty()).then_some(courier),
        cancelled: order_cancelled || line_cancelled(hit),
        order_status,
        applied_weight: applied,
    })
}

/// `foundShipment`.
fn found_shipment(shipments: &[&Value]) -> CResult<Option<Found>> {
    let with_id: Vec<&Value> = shipments.iter().copied().filter(|d| truthy(prop(Some(*d), "shipment_id"))).collect();
    let is_cancelled = |d: &Value| -> CResult<bool> {
        Ok(map_status(str_of(prop(Some(d), "current_tracking_status_code"))?, str_of(prop(Some(d), "shipment_status"))?) == "cancelled")
    };
    let mut hit = None;
    for d in &with_id {
        if !is_cancelled(d)? {
            hit = Some(*d);
            break;
        }
    }
    let Some(hit) = hit.or_else(|| with_id.first().copied()) else { return Ok(None) };
    let Some(id) = prop(Some(hit), "shipment_id").filter(|v| truthy(Some(*v))) else { return Ok(None) };
    let awb = str_of(prop(Some(hit), "awb"))?.map(js_trim).filter(|s| !s.is_empty()).map(str::to_string);
    let courier = str_of(qq(prop(Some(hit), "courier_name"), prop(Some(hit), "courierName")))?.map(js_trim).filter(|s| !s.is_empty()).map(str::to_string);
    Ok(Some(Found { id: Some(js_text(id)), said: String::new(), awb, courier_name: courier, cancelled: is_cancelled(hit)?, ..Found::default() }))
}

/// Everything booking reads from the input after the first request, checked before it: a shape TS
/// would throw on (or read in a way api-rs does not) hands back while nothing is sent.
fn booking_precheck(input: &Value) -> CResult<()> {
    order_ref(input, 0)?;
    package_of(input)?;
    order_amounts(input)?;
    parcel_item(input.get("lines"), "x", &json!(1))?;
    for l in lines_of(input)? {
        sku_of(l)?;
        num_in(field(l, "unitWeightGrams")?, 0.0, 0.0)?;
    }
    str_of(input.get("serviceId"))?;
    own_name(input.get("serviceLabel"))?;
    quoted_price(input)?;
    let to = input.get("to").filter(|t| t.is_object()).ok_or_else(|| port("the address is not an object"))?;
    if !matches!(to.get("phone"), Some(Value::String(_))) {
        return Err(port("the phone is not text"));
    }
    if !input.get("from").is_some_and(Value::is_object) {
        return Err(port("the from address is not an object"));
    }
    let ext = prop(input.get("pushed"), "externalOrderId");
    if truthy(ext) && !matches!(ext, Some(Value::String(_))) {
        return Err(port("pushed.externalOrderId is not text"));
    }
    Ok(())
}

/// `FoundShipment` / `OrderInfo`.
#[derive(Clone, Default)]
struct Found {
    id: Option<String>,
    said: String,
    awb: Option<String>,
    courier_name: Option<String>,
    cancelled: bool,
    order_status: Option<String>,
    applied_weight: Option<Value>,
}

/// `AssignedAwb`: codes and names as RapidShyp wrote them (the wrapper's are not trimmed).
struct Assigned {
    awb: String,
    courier_code: Option<Value>,
    courier_name: Option<Value>,
    applied_weight: Option<Value>,
}

/// `RefTaken`.
struct RefTaken {
    reference: String,
    cancelled: bool,
    said: String,
}

/// What `onTaken` gave: a booking, or the id given up.
enum Taken {
    Booked(Value),
    Ref(RefTaken),
}

/// What `sendOrder` gave.
enum Sent {
    Booked(Value),
    Sent { reference: String, result: Value, skipped: Vec<RefTaken> },
}

/// `opts.leave` of `checkWeight`.
enum Leave {
    ItThere,
    TakeBack,
}

/// `PickedCourier`.
struct Picked {
    name: String,
    price: Option<f64>,
}

/// `withSkipped`.
fn with_skipped(result: Value, skipped: &[RefTaken]) -> CResult<Value> {
    if skipped.is_empty() {
        return Ok(result);
    }
    let why = skipped.iter().map(|s| format!("{} was {} there", s.reference, if s.cancelled { "cancelled" } else { "already used" })).collect::<Vec<_>>().join(", ");
    let Value::Object(mut m) = result else { return Err(port("a booking result is not an object")) };
    let pr = js_text_opt(m.get("providerRef"));
    let note = format!("Booked as {pr} on RapidShyp ({why}). Search {pr} in RapidShyp's Orders to find it.");
    let earlier = m.get("bookingNote").filter(|v| truthy(Some(*v))).map(js_text);
    let joined = std::iter::once(note).chain(earlier).collect::<Vec<_>>().join(" ");
    m.insert("bookingNote".into(), json!(joined));
    Ok(Value::Object(m))
}

impl Rapidshyp {
    /// `assignAwb`.
    async fn assign_awb(&self, shipment_id: &str, courier_code: Option<&str>) -> CResult<Assigned> {
        let result = self.post(ASSIGN_AWB, &json!({ "shipment_id": shipment_id, "courier_code": courier_code.unwrap_or("") })).await?;
        let awb = field(&result, "awb")?;
        if !truthy(awb) {
            let remarks = str_of(field(&result, "remarks")?)?;
            return Err(order_refused("RapidShyp did not assign an AWB", remarks));
        }
        let Some(Value::String(awb)) = awb else { return Err(port("assign_awb's awb is not text")) };
        let trimmed = |k: &str| -> CResult<Option<Value>> { Ok(str_of(result.get(k))?.map(js_trim).filter(|s| !s.is_empty()).map(|s| json!(s))) };
        Ok(Assigned {
            awb: awb.clone(),
            courier_code: trimmed("courier_code")?,
            courier_name: trimmed("courier_name")?,
            applied_weight: qq(result.get("applied_weight"), None).filter(|v| !v.is_null()).cloned(),
        })
    }

    /// Label PDF's link with every courier failure read as none (`.catch(() => undefined)`).
    async fn label_link_quiet(&self, shipment_id: &str) -> CResult<Option<String>> {
        match self.ask_label(&[shipment_id.to_string()]).await {
            Ok(r) => Ok(r.url),
            Err(p @ CourierErr::Port(_)) => Err(p),
            Err(_) => Ok(None),
        }
    }

    /// `finishBooking`.
    async fn finish_booking(&self, shipment_id: &str, assigned: &Assigned, order_ref: &str, label_url: Option<&Value>, pickup_scheduled: bool, note: Option<String>) -> CResult<Value> {
        // `schedulePickupForShipment(..).catch(() => undefined)`: every way `postJson` fails is a
        // throw in TS too, so all of them are "no answer".
        let pickup = if pickup_scheduled {
            None
        } else {
            self.post(SCHEDULE_PICKUP, &json!({ "shipment_id": shipment_id, "awb": assigned.awb })).await.ok()
        };
        let scheduled = pickup_scheduled || pickup_taken(pickup.as_ref());
        let moved = pickup_moved_awb(pickup.as_ref(), &assigned.awb);
        let given = if truthy(label_url) {
            match label_url {
                Some(Value::String(s)) => Some(s.clone()),
                _ => return Err(port("the wrapper's labelURL is not text")),
            }
        } else {
            self.label_link_quiet(shipment_id).await?
        };
        let label = given.filter(|g| https_link(g));
        let mut out = Map::new();
        out.insert("waybill".into(), json!(moved.clone().unwrap_or_else(|| assigned.awb.clone())));
        if moved.is_some() {
            out.insert("awbChangedFrom".into(), json!(assigned.awb));
        }
        out.insert("providerRef".into(), json!(order_ref));
        match label {
            Some(l) => out.insert("labelUrl".into(), json!(l)),
            None => out.insert("labelViaProvider".into(), json!(true)),
        };
        let (cc, cn) = (assigned.courier_code.as_ref(), assigned.courier_name.as_ref());
        if truthy(cc) || truthy(cn) {
            let mut svc = Map::new();
            if truthy(cc) {
                svc.insert("id".into(), cc.cloned().unwrap_or(Value::Null));
            }
            if truthy(cn) {
                svc.insert("label".into(), cn.cloned().unwrap_or(Value::Null));
            }
            out.insert("bookedService".into(), Value::Object(svc));
        }
        if scheduled {
            out.insert("pickupScheduled".into(), json!(true));
        }
        if let Some(n) = note.filter(|n| !n.is_empty()) {
            out.insert("bookingNote".into(), json!(n));
        }
        Ok(Value::Object(out))
    }

    /// `courierQuote`: the courier with this code on the parcel's route.
    async fn courier_quote(&self, input: &Value, code: &str) -> CResult<Option<(Option<String>, Option<f64>)>> {
        let fp = super::courier_core::js_prop(input.get("from"), "pincode")?;
        let origin_owned = json!(self.origin_pincode);
        let origin = if truthy(fp) { fp } else { Some(&origin_owned) };
        let dest = super::courier_core::js_prop(input.get("to"), "pincode")?;
        let weight = num_in(input.get("weightGrams"), 500.0, 500.0)?;
        let declared = num_in(input.get("valuePaise"), f64::NAN, 0.0)? / 100.0;
        let cod = input.get("paymentMode") == Some(&json!("cod"));
        let list = self.serviceability(Self::svc_body(origin, dest, weight, declared, cod, false)).await?;
        let Some(hit) = list.iter().find(|c| text_or_empty(c.get("courier_code")) == code) else { return Ok(None) };
        let price = js_to_number(hit.get("total_freight"))?;
        let name = str_of(hit.get("courier_name"))?.map(js_trim).filter(|s| !s.is_empty()).map(str::to_string);
        Ok(Some((name, (price.is_finite() && price > 0.0).then(|| js_round(price * 100.0)))))
    }

    /// `pickedCourier`.
    async fn picked_courier(&self, input: &Value, want_price: bool) -> CResult<Picked> {
        let label = own_name(input.get("serviceLabel"))?;
        let price = quoted_price(input)?;
        let missing = label.is_none() || (want_price && price.is_none());
        let sid = input.get("serviceId");
        let found = if missing && truthy(sid) {
            let code = str_of(sid)?.unwrap_or("");
            match self.courier_quote(input, code).await {
                Ok(f) => f,
                Err(p @ CourierErr::Port(_)) => return Err(p),
                Err(_) => None,
            }
        } else {
            None
        };
        let (found_name, found_price) = found.unwrap_or((None, None));
        let name = match label.or(found_name) {
            Some(n) => n,
            None => courier_name_of(input)?,
        };
        Ok(Picked { name, price: price.or(found_price) })
    }

    /// `courierRefused`.
    async fn courier_refused(&self, input: &Value, error: CourierErr, note: &str) -> CResult<CourierErr> {
        let (status, reason) = match &error {
            CourierErr::Courier { kind, status, reason, .. } => {
                if *kind != Kind::Rejected && reason.is_none() {
                    return Ok(error);
                }
                (*status, reason.clone())
            }
            _ => return Ok(error),
        };
        let remark = reason.as_deref().map(js_trim).filter(|r| !r.is_empty()).unwrap_or("no detail returned").to_string();
        let courier = self.picked_courier(input, mentions_wallet(Some(remark.as_str()))).await?;
        let known = match wallet_advice(Some(remark.as_str()), courier.price)? {
            Some(w) => Some(w),
            None if awb_taken(&remark) => None,
            None => explain(Some(remark.as_str())).map(str::to_string),
        };
        let advice = known.unwrap_or_else(|| "Pick another courier and book again.".into());
        Ok(CourierErr::Courier {
            kind: Kind::Rejected,
            provider: ID.to_string(),
            message: format!("RapidShyp would not book {}. {note} {advice} ({remark})", courier.name),
            status,
            detail: None,
            reason,
        })
    }

    /// `alreadyThere`.
    async fn already_there(&self, input: &Value, reference: &str, reason: Option<String>, refusal_said: Option<&str>) -> CResult<CourierErr> {
        let courier = self.picked_courier(input, mentions_wallet(refusal_said)).await?;
        let message = match wallet_advice(refusal_said, courier.price)? {
            Some(w) => format!(
                "RapidShyp would not book {} on order {reference}, which an earlier booking left there. {w} ({})",
                courier.name,
                refusal_said.unwrap_or("undefined")
            ),
            None => format!(
                "Order {reference} is already on RapidShyp from an earlier booking. Open order {reference} in RapidShyp (Orders, search {reference}) and assign {} there, then add its AWB here with Ship › Shipped yourself.",
                courier.name
            ),
        };
        Ok(rejected(message, reason))
    }

    /// `alreadyBooked`.
    async fn already_booked(&self, reference: &str, found: &Found) -> CResult<Value> {
        let id = found.id.clone().unwrap_or_default();
        let awb = found.awb.clone().unwrap_or_default();
        let Some(courier) = found.courier_name.clone().filter(|c| !c.is_empty()) else {
            return Err(rejected(
                format!("Order {reference} is already booked on RapidShyp from an earlier booking, on AWB {awb}, but RapidShyp did not say which courier. Check order {reference} in RapidShyp (Orders, search {reference}), then add AWB {awb} here with Ship › Shipped yourself."),
                Some(format!("shipment {id}, AWB {awb}, no courier name")),
            ));
        };
        let given = self.label_link_quiet(&id).await?;
        let mut out = Map::new();
        out.insert("waybill".into(), json!(awb));
        out.insert("providerRef".into(), json!(reference));
        match given.filter(|g| https_link(g)) {
            Some(l) => out.insert("labelUrl".into(), json!(l)),
            None => out.insert("labelViaProvider".into(), json!(true)),
        };
        out.insert("bookedService".into(), json!({ "label": courier }));
        Ok(Value::Object(out))
    }

    /// `takeBack`.
    async fn take_back(&self, order_ref: &str) -> CResult<String> {
        match self.cancel_inner(order_ref, None).await {
            Ok(()) => Ok(format!("We cancelled order {order_ref} on RapidShyp, so nothing is left there.")),
            Err(p @ CourierErr::Port(_)) => Err(p),
            Err(_) => Ok(format!("Order {order_ref} is still on RapidShyp: cancel it there before booking again.")),
        }
    }

    /// `lookUpOrderInfo`.
    async fn look_up_order_info(&self, order_ref: &str, shipment_id: Option<&str>) -> CResult<Found> {
        let q = format!("{GET_ORDERS_INFO}?order_id={}&channel_order_id={}", form_enc(order_ref), form_enc(order_ref));
        match self.get(&q).await {
            Ok(answer) => read_order_info(&answer, shipment_id),
            Err(e) => Ok(Found { said: format!("failed: {}", err_msg(&e)?), ..Found::default() }),
        }
    }

    /// `findShipmentId`: Track Order by order id, then with the receiver's 10-digit phone.
    async fn find_shipment_id(&self, order_id: &str, phone: &str) -> CResult<Found> {
        let digits: Vec<char> = phone.chars().filter(char::is_ascii_digit).collect();
        let phone10: String = digits[digits.len().saturating_sub(10)..].iter().collect();
        let asks = [("by order id", json!({ "orderId": order_id })), ("with phone", json!({ "orderId": order_id, "contact": phone10 }))];
        let mut said = Vec::new();
        for (label, body) in asks {
            match self.post(TRACK_ORDER, &body).await {
                Ok(data) => {
                    let shipments = details_of(&data)?;
                    if let Some(f) = found_shipment(&shipments)? {
                        return Ok(f);
                    }
                    let msg = text_or_empty(prop(Some(&data), "msg"));
                    let records = match prop(Some(&data), "records") {
                        Some(Value::Array(a)) => a.len(),
                        _ => 0,
                    };
                    said.push(format!(
                        "{label}: success {}, \"{msg}\", {records} records, {} shipments",
                        js_text_opt(prop(Some(&data), "success")),
                        shipments.len()
                    ));
                }
                Err(e) => said.push(format!("{label}: {}", err_msg(&e)?)),
            }
        }
        Ok(Found { said: said.join("; "), ..Found::default() })
    }

    /// `approveForShipmentId`.
    async fn approve_for_shipment_id(&self, order_ref: &str) -> CResult<(Option<String>, String)> {
        match self.post(APPROVE_ORDERS, &json!({ "order_id": [order_ref], "store_name": self.store_name })).await {
            Ok(r) => {
                let id = any_shipment_id(&r, 0);
                let said = if id.is_some() { String::new() } else { super::courier_core::js_slice16(&js_json(&r), 120)? };
                Ok((id, said))
            }
            Err(e) => Ok((None, format!("failed: {}", err_msg(&e)?))),
        }
    }

    /// `shipmentIdOf`: one Track Order lookup (`SHIPMENT_LOOKUP_WAITS_MS = [0]`).
    async fn shipment_id_of(&self, input: &Value, result: &Value, order_ref: &str) -> CResult<(Option<String>, String)> {
        if let Some(direct) = created_shipment_id(result) {
            return Ok((Some(direct), String::new()));
        }
        let found = self.find_shipment_id(order_ref, phone_of(input)).await?;
        if nonempty(&found.id) {
            return Ok((found.id, found.said));
        }
        Ok((None, found.said))
    }

    /// `packageRefusal`: (RapidShyp's remark when it did not take the package, the shipment id).
    async fn package_refusal(&self, order_ref: &str, input: &Value) -> CResult<(Option<String>, Option<String>)> {
        let body = json!({ "orderId": order_ref, "store_name": self.store_name, "packageDetails": package_value(package_of(input)?) });
        let r = match self.post(ORDER_UPDATE, &body).await {
            Ok(r) => r,
            Err(CourierErr::Courier { reason, message, .. }) => {
                return Ok((Some(reason.as_deref().map(js_trim).filter(|x| !x.is_empty()).map(str::to_string).unwrap_or(message)), None));
            }
            Err(CourierErr::Plain(m)) => return Ok((Some(m), None)),
            Err(p) => return Err(p),
        };
        let ok = text_or_empty(prop(Some(&r), "status")).to_lowercase() == "success";
        let skipped = str_of(prop(Some(&r), "not_updated_fields"))?.is_some_and(|f| f.to_lowercase().contains("package"));
        if !ok || skipped {
            let remark = str_of(prop(Some(&r), "remarks"))?.map(js_trim);
            let fields = str_of(prop(Some(&r), "not_updated_fields"))?.map(js_trim);
            let mut parts = Vec::new();
            if let Some(rm) = remark.filter(|x| !x.is_empty() && x.to_lowercase() != "success") {
                parts.push(rm.to_string());
            }
            if let Some(f) = fields.filter(|x| !x.is_empty()) {
                parts.push(format!("not updated: {f}"));
            }
            let said = if parts.is_empty() {
                let st = match prop(Some(&r), "status") {
                    None | Some(Value::Null) => "missing".to_string(),
                    v => js_text_opt(v),
                };
                format!("status {st}, no remark")
            } else {
                parts.join("; ")
            };
            return Ok((Some(said), None));
        }
        let list: &[Value] = match prop(Some(&r), "updated_shipment_details") {
            None | Some(Value::Null) => &[],
            Some(Value::Array(a)) => a,
            Some(_) => return Err(port("updated_shipment_details is not a list")),
        };
        let id_of = |d: &Value| qq(prop(Some(d), "shipment_id"), prop(Some(d), "shipmentId")).cloned();
        let line = list.iter().find(|d| truthy(id_of(d).as_ref()));
        let id = line.and_then(id_of);
        let sid = match id {
            None | Some(Value::Null) => None,
            Some(v) => Some(js_text(&v)).filter(|s| !s.is_empty()),
        };
        Ok((None, sid))
    }

    /// `updatePushedPackage`.
    async fn update_pushed_package(&self, order_ref: &str, input: &Value) -> CResult<Option<String>> {
        let (refused, sid) = self.package_refusal(order_ref, input).await?;
        let Some(refused) = refused.filter(|r| !r.is_empty()) else { return Ok(sid) };
        Err(rejected(
            format!("RapidShyp would not take this parcel's weight and size for order {order_ref}, so it was not booked (it would bill the size it was first sent with). Open order {order_ref} in RapidShyp, set the package and book it there, then add its AWB here with Ship › Shipped yourself. RapidShyp said: {refused}"),
            Some(format!("order_update: {refused}")),
        ))
    }

    /// `appliedWeight`.
    async fn applied_weight(&self, input: &Value, reference: &str, shipment_id: &str) -> CResult<Weight> {
        let info = self.look_up_order_info(reference, Some(shipment_id)).await?;
        if info.id.as_deref() == Some(shipment_id) {
            read_weight(info.applied_weight.as_ref(), input)
        } else {
            Ok(Weight::Unknown)
        }
    }

    /// `checkWeight`: (shipment id to use, timeline note).
    async fn check_weight(&self, input: &Value, reference: &str, shipment_id: &str, package_set: bool, leave: Leave) -> CResult<(String, Option<String>)> {
        let mut id = shipment_id.to_string();
        let mut read = self.applied_weight(input, reference, &id).await?;
        if matches!(read, Weight::Heavy(_)) && !package_set {
            let first = read.clone();
            let (refused, sid) = self.package_refusal(reference, input).await?;
            if let Some(s) = sid {
                id = s;
            }
            read = self.applied_weight(input, reference, &id).await?;
            if matches!(read, Weight::Unknown) && refused.as_deref().is_some_and(|r| !r.is_empty()) {
                read = first;
            }
        }
        let grams = match read {
            Weight::Unclear(said) => {
                let note = unclear_note(&said, input, reference)?;
                return Ok((id, Some(note)));
            }
            Weight::Heavy(g) => g,
            _ => return Ok((id, None)),
        };
        let (billed, sent) = (kg_text(grams), sent_kg(input)?);
        let left = match leave {
            Leave::ItThere => cancel_it_there(reference),
            Leave::TakeBack => self.take_back(reference).await?,
        };
        let products = product_weights(input)?;
        Err(rejected(
            format!("RapidShyp would bill order {reference} as {billed}, but this parcel is {sent}, so it was not booked. {left} RapidShyp uses the weights saved in its own product list. In RapidShyp > Settings > Product, correct the weight (and size) of {products}. Then book again."),
            Some(format!("applied weight {} g, sent {} g", js_num_f(grams), js_text_opt(input.get("weightGrams")))),
        ))
    }

    /// `buildOrderPayload`.
    fn order_payload(&self, input: &Value, reference: &str) -> CResult<Value> {
        let parcel = package_of(input)?;
        let to = input.get("to");
        let mut addr = Map::new();
        super::courier_core::js_put(&mut addr, "firstName", super::courier_core::js_prop(to, "name")?);
        super::courier_core::js_put(&mut addr, "addressLine1", super::courier_core::js_prop(to, "line1")?);
        addr.insert("addressLine2".into(), qq(super::courier_core::js_prop(to, "line2")?, None).cloned().unwrap_or_else(|| json!("")));
        super::courier_core::js_put(&mut addr, "pinCode", super::courier_core::js_prop(to, "pincode")?);
        super::courier_core::js_put(&mut addr, "phone", super::courier_core::js_prop(to, "phone")?);
        let mut b = Map::new();
        b.insert("orderId".into(), json!(reference));
        b.insert("orderDate".into(), json!(&now_iso()[..10]));
        b.insert("storeName".into(), json!(self.store_name));
        b.insert("billingIsShipping".into(), json!(true));
        b.insert("pickupAddressName".into(), json!(self.pickup_address_name));
        b.insert("shippingAddress".into(), Value::Object(addr));
        b.insert("orderItems".into(), json!([parcel_item(input.get("lines"), reference, &js_num(parcel.3))?]));
        b.insert("paymentMethod".into(), json!(if input.get("paymentMode") == Some(&json!("cod")) { "COD" } else { "PREPAID" }));
        for (k, v) in order_amounts(input)? {
            b.insert(k.into(), v);
        }
        b.insert("packageDetails".into(), package_value(parcel));
        Ok(Value::Object(b))
    }

    /// `sendOrder`: the order under the order number, then its suffixes while RapidShyp holds them.
    async fn send_order(&self, input: &Value, path: &str, chosen: Option<&str>) -> CResult<Sent> {
        let mut skipped: Vec<RefTaken> = Vec::new();
        for skip in 0..MAX_ORDER_REF_TRIES {
            let reference = order_ref(input, skip)?;
            let body = self.order_payload(input, &reference)?;
            let remark = match self.post(path, &body).await {
                Ok(result) => {
                    let created = field(&result, "orderCreated")? == Some(&Value::Bool(true)) || text_or_empty(field(&result, "status")?).to_uppercase() == "SUCCESS";
                    let remarks = match field(&result, "remarks")? {
                        None | Some(Value::Null) => None,
                        Some(v) => Some(js_text(v)),
                    };
                    if created || !is_duplicate_remark(remarks.as_deref().unwrap_or("")) {
                        return Ok(Sent::Sent { reference, result, skipped });
                    }
                    remarks
                }
                Err(e) => match &e {
                    CourierErr::Courier { reason, .. } if is_duplicate_remark(reason.as_deref().unwrap_or("")) => reason.clone(),
                    _ => return Err(e),
                },
            };
            let answer = match chosen {
                Some(code) => self.book_existing(input, &reference, code, remark).await?,
                None => self.live_or_taken(input, &reference, remark).await?,
            };
            match answer {
                Taken::Booked(v) => return Ok(Sent::Booked(with_skipped(v, &skipped)?)),
                Taken::Ref(t) => skipped.push(t),
            }
        }
        let first = match skipped.first() {
            Some(s) => s.reference.clone(),
            None => order_ref(input, 0)?,
        };
        let last = skipped.last().map_or_else(|| first.clone(), |s| s.reference.clone());
        Err(rejected(
            format!(
                "RapidShyp already holds order ids {first} to {last}, each cancelled or used there, so order {} could not be booked under a new id. Book it in RapidShyp under another order id, then add its AWB here with Ship › Shipped yourself.",
                js_text_opt(input.get("orderNumber"))
            ),
            Some(skipped.iter().map(|s| format!("{}: {}", s.reference, s.said)).collect::<Vec<_>>().join(" | ")),
        ))
    }

    /// `settledThere`.
    async fn settled_there(&self, reference: &str, found: &Found, said: &[String]) -> CResult<Option<Taken>> {
        if found.cancelled {
            return Ok(Some(Taken::Ref(RefTaken {
                reference: reference.to_string(),
                cancelled: true,
                said: format!("{}; shipment {} cancelled", said.join("; "), found.id.clone().unwrap_or_default()),
            })));
        }
        if nonempty(&found.id) && nonempty(&found.awb) {
            return Ok(Some(Taken::Booked(self.already_booked(reference, found).await?)));
        }
        Ok(None)
    }

    /// `bookExisting`: the order an earlier booking left under `reference`, with the picked courier.
    async fn book_existing(&self, input: &Value, reference: &str, courier_code: &str, remark: Option<String>) -> CResult<Taken> {
        let mut said = vec![format!("create_order: {}", remark.unwrap_or_default())];
        let info = self.look_up_order_info(reference, None).await?;
        let info_answered = !info.said.starts_with("failed");
        said.push(format!(
            "get_orders_info: {}",
            if info.said.is_empty() { format!("shipment {}, {}", u(&info.id), info.order_status.clone().unwrap_or_default()) } else { info.said.clone() }
        ));
        let mut found = info.clone();
        if !nonempty(&info.id) && !info.cancelled {
            found = self.find_shipment_id(reference, phone_of(input)).await?;
            said.push(format!("track_order: {}", if found.said.is_empty() { format!("shipment {}", u(&found.id)) } else { found.said.clone() }));
        }
        if let Some(t) = self.settled_there(reference, &found, &said).await? {
            return Ok(t);
        }
        let updated = self.update_pushed_package(reference, input).await?;
        let mut shipment_id = found.id.clone().or(updated);
        static NOT_APPROVED: OnceLock<Regex> = OnceLock::new();
        static ALREADY_APPROVED: OnceLock<Regex> = OnceLock::new();
        if !nonempty(&found.id) || js_re(&NOT_APPROVED, r"(?i)pending|unapproved|unprocessed|^new|created").is_match(info.order_status.as_deref().unwrap_or("")) {
            let (approved_id, approved_said) = self.approve_for_shipment_id(reference).await?;
            said.push(format!("approve_orders: {}", if approved_said.is_empty() { format!("shipment {}", u(&approved_id)) } else { approved_said.clone() }));
            if shipment_id.is_none() {
                shipment_id = approved_id;
            }
            if !nonempty(&shipment_id) && js_re(&ALREADY_APPROVED, r"(?i)already approved").is_match(&approved_said) {
                let again = self.look_up_order_info(reference, None).await?;
                said.push(format!("get_orders_info after approve: {}", if again.said.is_empty() { format!("shipment {}", u(&again.id)) } else { again.said.clone() }));
                if let Some(t) = self.settled_there(reference, &again, &said).await? {
                    return Ok(t);
                }
                shipment_id = again.id.clone();
            }
            if !nonempty(&shipment_id) {
                let why = said.join("; ");
                if cancel_word(&approved_said) {
                    return Ok(Taken::Ref(RefTaken { reference: reference.to_string(), cancelled: true, said: why }));
                }
                if info_answered {
                    return Ok(Taken::Ref(RefTaken { reference: reference.to_string(), cancelled: false, said: why }));
                }
                return Err(self.already_there(input, reference, Some(why), None).await?);
            }
        }
        let Some(sid) = shipment_id.filter(|s| !s.is_empty()) else {
            return Err(self.already_there(input, reference, Some(said.join("; ")), None).await?);
        };
        self.assign_there(input, reference, &sid, courier_code, &said.join("; ")).await
    }

    /// `liveOrTaken`: no courier picked and `reference` is taken.
    async fn live_or_taken(&self, input: &Value, reference: &str, remark: Option<String>) -> CResult<Taken> {
        let mut said = vec![format!("wrapper: {}", remark.unwrap_or_default())];
        let info = self.look_up_order_info(reference, None).await?;
        said.push(format!(
            "get_orders_info: {}",
            if info.said.is_empty() { format!("shipment {}, {}", u(&info.id), info.order_status.clone().unwrap_or_default()) } else { info.said.clone() }
        ));
        let mut found = info.clone();
        if !nonempty(&info.awb) && !info.cancelled {
            found = self.find_shipment_id(reference, phone_of(input)).await?;
            said.push(format!("track_order: {}", if found.said.is_empty() { format!("shipment {}", u(&found.id)) } else { found.said.clone() }));
        }
        if !found.cancelled && nonempty(&found.id) && nonempty(&found.awb) {
            return Ok(Taken::Booked(self.already_booked(reference, &found).await?));
        }
        Ok(Taken::Ref(RefTaken { reference: reference.to_string(), cancelled: found.cancelled || info.cancelled, said: said.join("; ") }))
    }

    /// `assignThere`.
    async fn assign_there(&self, input: &Value, reference: &str, shipment_id: &str, courier_code: &str, why: &str) -> CResult<Taken> {
        let (_, weight_note) = self.check_weight(input, reference, shipment_id, true, Leave::ItThere).await?;
        let assigned = match self.assign_awb(shipment_id, Some(courier_code)).await {
            Ok(a) => a,
            Err(e) => {
                let CourierErr::Courier { kind, message, reason, .. } = &e else { return Err(e) };
                if *kind != Kind::Rejected && reason.is_none() {
                    return Err(e);
                }
                let refusal_said = reason.as_deref().map(js_trim).filter(|r| !r.is_empty()).map(str::to_string).unwrap_or_else(|| message.clone());
                let said = format!("{why}; assign_awb: {refusal_said}");
                if cancel_word(&refusal_said) {
                    return Ok(Taken::Ref(RefTaken { reference: reference.to_string(), cancelled: true, said }));
                }
                return Err(self.already_there(input, reference, Some(said), Some(refusal_said.as_str())).await?);
            }
        };
        let note = booked_weight_note(assigned.applied_weight.as_ref(), input, reference, weight_note)?;
        Ok(Taken::Booked(self.finish_booking(shipment_id, &assigned, reference, None, false, note).await?))
    }

    /// `bookPushed`: a pending order pushed before 8 Dec 2026.
    async fn book_pushed(&self, input: &Value, shipment_id: &str) -> CResult<Value> {
        let ext = prop(input.get("pushed"), "externalOrderId");
        let order_ref = match ext {
            Some(Value::String(s)) if !s.is_empty() => s.clone(),
            _ => order_ref(input, 0)?,
        };
        self.update_pushed_package(&order_ref, input).await?;
        let (_, weight_note) = self.check_weight(input, &order_ref, shipment_id, true, Leave::ItThere).await?;
        let assigned = match self.assign_awb(shipment_id, str_of(input.get("serviceId"))?).await {
            Ok(a) => a,
            Err(e) => return Err(self.courier_refused(input, e, "The order is still on RapidShyp, not booked.").await?),
        };
        let note = booked_weight_note(assigned.applied_weight.as_ref(), input, &order_ref, weight_note)?;
        self.finish_booking(shipment_id, &assigned, &order_ref, None, false, note).await
    }

    /// `bookChosen`: create_order with no courier, then assign the merchant's.
    async fn book_chosen(&self, input: &Value, courier_code: &str) -> CResult<Value> {
        let (reference, result, skipped) = match self.send_order(input, CREATE_ORDER, Some(courier_code)).await? {
            Sent::Booked(v) => return Ok(v),
            Sent::Sent { reference, result, skipped } => (reference, result, skipped),
        };
        let order_id = field(&result, "order_id")?;
        let created = created_shipment_id(&result);
        if !truthy(order_id) && created.is_none() {
            return Err(order_refused("RapidShyp rejected the order", str_of(result.get("remarks"))?));
        }
        let order_ref = if truthy(order_id) { js_text_opt(order_id) } else { reference.clone() };
        let approved: (Option<String>, String) = match &created {
            Some(id) => (Some(id.clone()), String::new()),
            None => self.approve_for_shipment_id(&order_ref).await?,
        };
        let lookup = if nonempty(&approved.0) { approved.clone() } else { self.shipment_id_of(input, &result, &order_ref).await? };
        let Some(found_id) = lookup.0.clone().filter(|s| !s.is_empty()) else {
            let courier = self.picked_courier(input, false).await?.name;
            return Err(rejected(
                format!("Order {order_ref} is now on RapidShyp without a courier: RapidShyp does not let us assign {courier} to a new order. Open order {order_ref} in RapidShyp and assign {courier} there, then add its AWB here with Ship › Shipped yourself."),
                Some(format!("create_order: {}; approve_orders: {}; track_order: {}", create_answer(&result)?, approved.1, lookup.1)),
            ));
        };
        let (shipment_id, weight_note) = self.check_weight(input, &order_ref, &found_id, false, Leave::TakeBack).await?;
        let assigned = match self.assign_awb(&shipment_id, Some(courier_code)).await {
            Ok(a) => a,
            Err(e) => {
                let note = self.take_back(&order_ref).await?;
                return Err(self.courier_refused(input, e, &note).await?);
            }
        };
        let note = booked_weight_note(assigned.applied_weight.as_ref(), input, &order_ref, weight_note)?;
        with_skipped(self.finish_booking(&shipment_id, &assigned, &order_ref, None, false, note).await?, &skipped)
    }

    /// `bookByPriority`: the wrapper books by the account's courier priority.
    async fn book_by_priority(&self, input: &Value) -> CResult<Value> {
        let (reference, order, skipped) = match self.send_order(input, WRAPPER, None).await? {
            Sent::Booked(v) => return Ok(v),
            Sent::Sent { reference, result, skipped } => (reference, result, skipped),
        };
        if !truthy(field(&order, "orderCreated")?) {
            return Err(order_refused("RapidShyp rejected the order", str_of(order.get("remarks"))?));
        }
        let first: Option<&Value> = match order.get("shipment") {
            None | Some(Value::Null) => None,
            Some(Value::Array(a)) => a.first(),
            Some(Value::Object(m)) => m.get("0"),
            Some(_) => return Err(port("the wrapper's shipment is not a list")),
        };
        let shipment_id = match prop(first, "shipmentId") {
            None | Some(Value::Null) => None,
            Some(v) => Some(js_text(v)).filter(|s| !s.is_empty()),
        };
        let Some(shipment_id) = shipment_id else {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "RapidShyp created the order but returned no shipment id."));
        };
        let mut assign_said: Option<String> = None;
        let first_awb = prop(first, "awb");
        let assigned = if truthy(first_awb) {
            let Some(Value::String(awb)) = first_awb else { return Err(port("the wrapper's awb is not text")) };
            Some(Assigned {
                awb: awb.clone(),
                courier_code: prop(first, "courierCode").cloned(),
                courier_name: prop(first, "courierName").cloned(),
                applied_weight: prop(first, "appliedWeight").cloned(),
            })
        } else {
            match self.assign_awb(&shipment_id, None).await {
                Ok(a) => Some(a),
                Err(p @ CourierErr::Port(_)) => return Err(p),
                Err(e) => {
                    if let CourierErr::Courier { reason, .. } = &e {
                        assign_said = reason.as_deref().map(js_trim).filter(|r| !r.is_empty()).map(str::to_string);
                    }
                    None
                }
            }
        };
        let Some(assigned) = assigned.filter(|a| !a.awb.is_empty()) else {
            let remark = match assign_said {
                Some(s) => Some(s),
                None => str_of(order.get("remarks"))?.map(|r| js_trim(r).to_string()),
            };
            if let Some(w) = wallet_advice(remark.as_deref(), quoted_price(input)?)? {
                return Err(rejected(
                    format!("RapidShyp created shipment {shipment_id} but could not assign a courier. {w} ({})", remark.clone().unwrap_or_else(|| "undefined".into())),
                    remark,
                ));
            }
            return Err(order_refused(&format!("RapidShyp created shipment {shipment_id} but could not assign a courier"), str_of(order.get("remarks"))?));
        };
        let order_id = order.get("orderId");
        let order_ref = if truthy(order_id) {
            match order_id {
                Some(Value::String(s)) => s.clone(),
                _ => return Err(port("the wrapper's orderId is not text")),
            }
        } else {
            reference
        };
        let note = booked_weight_note(assigned.applied_weight.as_ref(), input, &order_ref, None)?;
        let scheduled = prop(first, "pickupScheduled") == Some(&Value::Bool(true));
        let booked = self.finish_booking(&shipment_id, &assigned, &order_ref, prop(first, "labelURL"), scheduled, note).await?;
        with_skipped(booked, &skipped)
    }

    /// `bookRapidshypShipment`.
    async fn book(&self, input: &Value) -> CResult<Value> {
        booking_precheck(input)?;
        let pushed_shipment = prop(input.get("pushed"), "externalShipmentId");
        if truthy(pushed_shipment) {
            let Some(Value::String(sid)) = pushed_shipment else { return Err(port("pushed.externalShipmentId is not text")) };
            return self.book_pushed(input, sid).await;
        }
        let sid = input.get("serviceId");
        if truthy(sid) {
            let Some(Value::String(code)) = sid else { return Err(port("serviceId is not text")) };
            return self.book_chosen(input, code).await;
        }
        self.book_by_priority(input).await
    }
}

/// `input.to.phone` (checked to be text before booking starts).
fn phone_of(input: &Value) -> &str {
    input.get("to").and_then(|t| t.get("phone")).and_then(Value::as_str).unwrap_or("")
}

impl Courier for Rapidshyp {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "quoteIsCharge" => Some(json!(false)),
            "pickupPerParcel" => Some(json!(true)),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions" | "openConnections" | "schedulePickup" | "getLabel" | "cancelPushedOrder" | "ndrAction" | "createReturnPickup" | "listPickupLocations")
    }
    /// `listPickupLocations` (Fetch Pickup Location API): one object or a list; rows with a
    /// truthy `pickup_name`. A row TS would throw on (null) fails the whole list, as in TS.
    fn list_pickup_locations(&self) -> Fut<'_, Vec<Value>> {
        Box::pin(async move {
            let data = self.get("/rapidshyp/apis/v1/fetch_pickup_location").await?;
            let list = match data {
                Value::Array(a) => a,
                other => vec![other],
            };
            let mut out = Vec::new();
            for l in &list {
                if l.is_null() {
                    return Err(CourierErr::Plain("Cannot read properties of null (reading 'pickup_name')".into()));
                }
                if !super::courier_js::truthy(l.get("pickup_name")) {
                    continue;
                }
                let mut o = Map::new();
                o.insert("name".into(), l["pickup_name"].clone());
                for (to, from) in [("city", "city"), ("pincode", "pin_code"), ("status", "status")] {
                    if let Some(v) = l.get(from) {
                        o.insert(to.into(), v.clone());
                    }
                }
                out.push(Value::Object(o));
            }
            Ok(out)
        })
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let weight = num_in(q.get("weightGrams"), 500.0, 500.0)?;
            let declared = num_in(q.get("declaredValue"), 0.0, 0.0)?;
            let body = |cod: bool| Self::svc_body(q.get("originPincode"), q.get("destinationPincode"), weight, declared, cod, false);
            let (prepaid, cod) = tokio::join!(self.serviceability(body(false)), self.serviceability(body(true)));
            let couriers = prepaid?;
            if couriers.is_empty() {
                return Ok(json!({
                    "provider": ID, "serviceable": false, "codAvailable": false, "prepaidAvailable": false,
                    "minTransitDays": null, "maxTransitDays": null, "reason": "No RapidShyp courier services this route.",
                }));
            }
            let cod_couriers = cod?;
            let mut days = Vec::new();
            for c in &couriers {
                if let Some(d) = edd_days(c.get("edd"))? {
                    days.push(d);
                }
            }
            Ok(json!({
                "provider": ID, "serviceable": true, "codAvailable": !cod_couriers.is_empty(), "prepaidAvailable": true,
                "minTransitDays": days.iter().min(), "maxTransitDays": days.iter().max(), "reason": null,
            }))
        })
    }
    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let paise = q.get("declaredValuePaise");
            let declared = if truthy(paise) { num_in(paise, 0.0, 0.0)? / 100.0 } else { 0.0 };
            let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
            let couriers = self.serviceability(Self::rate_body(q, declared, cod)?).await?;
            let Some(mut cheapest) = couriers.first() else { return Ok(None) };
            for c in &couriers[1..] {
                let price = js_to_number(c.get("total_freight"))?;
                let min_price = js_to_number(cheapest.get("total_freight"))?;
                if price.is_finite() && (!min_price.is_finite() || price < min_price) {
                    cheapest = c;
                }
            }
            let price = js_to_number(cheapest.get("total_freight"))?;
            if !price.is_finite() {
                return Ok(None);
            }
            let days = edd_days(cheapest.get("edd"))?;
            Ok(Some(json!({ "pricePaise": js_num(js_round(price * 100.0)), "minTransitDays": days, "maxTransitDays": days })))
        })
    }
    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(async move {
            let declared = num_in(q.get("declaredValuePaise"), f64::NAN, 0.0)? / 100.0;
            let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
            let (a, b) = tokio::join!(self.serviceability(Self::rate_body(q, declared, cod)?), self.serviceability(Self::rate_body(q, declared, true)?));
            let (couriers, cod_couriers) = match (a, b) {
                (Ok(a), Ok(b)) => (a, b),
                (Err(e), Ok(_)) | (Ok(_), Err(e)) => return Err(e),
                // `Promise.all` rejects with whichever fails first.
                (Err(e1), Err(e2)) if format!("{e1:?}") == format!("{e2:?}") => return Err(e1),
                (Err(_), Err(_)) => return Err(port("both serviceability asks failed differently; TS takes whichever failed first")),
            };
            let cod_codes: Vec<Option<&Value>> = cod_couriers.iter().map(|c| c.get("courier_code")).collect();
            // `Set.has` (SameValueZero; absent and null differ).
            let same = |a: Option<&Value>, b: Option<&Value>| match (a, b) {
                (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
                (x, y) => x == y,
            };
            let mut out = Vec::new();
            for c in &couriers {
                let price = js_to_number(c.get("total_freight"))?;
                let code = c.get("courier_code");
                if !truthy(code) || !price.is_finite() || price <= 0.0 {
                    continue;
                }
                let days = edd_days(c.get("edd"))?;
                let name = match c.get("courier_name") {
                    None | Some(Value::Null) => json!("RapidShyp courier"),
                    Some(v) => v.clone(),
                };
                let carrier = if truthy(c.get("parent_courier_name")) { c.get("parent_courier_name").cloned().unwrap_or(Value::Null) } else { name.clone() };
                out.push(json!({
                    "serviceId": code,
                    "serviceLabel": name,
                    "carrier": carrier,
                    "pricePaise": js_num(js_round(price * 100.0)),
                    "minTransitDays": days,
                    "maxTransitDays": days,
                    "codAvailable": cod_codes.iter().any(|k| same(*k, code)),
                    "charges": [],
                    "chargeableWeightGrams": null,
                }));
            }
            Ok(out)
        })
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            let data = self.post(TRACK_ORDER, &json!({ "awb": waybill })).await?;
            tracking_of(waybill, &data)
        })
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.book(input))
    }
    fn cancel<'a>(&'a self, waybill: &'a str, cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(self.cancel_inner(waybill, cref))
    }
    fn cancel_pushed_order<'a>(&'a self, pushed: &'a Value) -> Fut<'a, ()> {
        Box::pin(async move {
            match pushed.get("externalOrderId") {
                Some(Value::String(id)) => self.cancel_inner(id, None).await,
                _ => Err(port("externalOrderId is not text")),
            }
        })
    }
    fn get_label<'a>(&'a self, waybill: &'a str, cref: Option<&'a Value>) -> Fut<'a, Vec<u8>> {
        Box::pin(self.get_label_inner(waybill, cref))
    }
    fn schedule_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.schedule_pickup_inner(input))
    }
    fn ndr_action<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let mut body = Map::new();
            if let Some(w) = input.get("waybill") {
                body.insert("awb".into(), w.clone());
            }
            let rto = input.get("action").and_then(Value::as_str) == Some("rto");
            body.insert("action".into(), json!(if rto { "RETURN" } else { "REATTEMPT" }));
            if truthy(input.get("phone")) {
                body.insert("phone".into(), input["phone"].clone());
            }
            if truthy(input.get("address")) {
                body.insert("address1".into(), input["address"].clone());
            }
            let result = self.post(NDR_ACTION, &Value::Object(body)).await?;
            let ok = js_string(field(&result, "status")?)?.to_uppercase() == "SUCCESS";
            if !ok {
                return Err(rejected(or_text(result.get("remarks"), "RapidShyp rejected the NDR action.")?, None));
            }
            Ok(json!({ "accepted": true }))
        })
    }
    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create_return_inner(input))
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move {
            let body = json!({
                "Pickup_pincode": self.origin_pincode,
                "Delivery_pincode": self.origin_pincode,
                "cod": false,
                "total_order_value": 100,
                "weight": 0.5,
            });
            match self.post(SERVICEABILITY, &body).await {
                Ok(_) => Ok(json!({ "ok": true, "message": format!("Connected to RapidShyp at {}.", self.base) })),
                Err(CourierErr::Courier { kind: Kind::Auth, .. }) => {
                    Ok(json!({ "ok": false, "message": "RapidShyp rejected the API key. Check Settings > API on the RapidShyp dashboard." }))
                }
                Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
                Err(p) => Err(p),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_numbers_print_as_js() {
        assert_eq!(js_num_f(5.0), "5");
        assert_eq!(js_num_f(1.08), "1.08");
        assert_eq!(js_num_f(0.01), "0.01");
        assert_eq!(js_num_f(1e-7), "1e-7");
        assert_eq!(js_num_f(1e21), "1e+21");
        assert_eq!(js_json(&json!({ "b": 1.0, "1": [0.5, "x"], "a": null })), r#"{"1":[0.5,"x"],"b":1,"a":null}"#);
    }

    #[test]
    fn rounding_and_numbers() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(0.49999999999999994), 0.0);
        assert_eq!(str_to_num(" 141.63 "), 141.63);
        assert_eq!(str_to_num(""), 0.0);
        assert_eq!(str_to_num("0x10"), 16.0);
        assert!(str_to_num("12abc").is_nan());
    }

    #[test]
    fn pincodes_and_remarks() {
        assert!(valid_pincode(Some("131 028")));
        assert!(!valid_pincode(Some("031028")));
        assert_eq!(
            refusal("", Some(" Invalid store name ")),
            "RapidShyp didn't accept the Store name in Apps → RapidShyp → Connect. It is usually DEFAULT. (Invalid store name)"
        );
        assert_eq!(refusal("RapidShyp rejected the order", None), "RapidShyp rejected the order: no detail returned");
    }

    #[test]
    fn statuses() {
        assert_eq!(map_status(Some("rto-del"), None), "rto");
        assert_eq!(map_status(None, Some("UNDELIVERED")), "in_transit");
        assert_eq!(map_status(None, Some("DELIVERED")), "delivered");
        assert_eq!(map_status(Some("XYZ"), Some("READY_TO_SHIP")), "created");
    }

    #[test]
    fn calendar_days() {
        assert_eq!(calendar_day_of("01-12-2026").ok().flatten().as_deref(), Some("2026-12-01"));
        assert_eq!(calendar_day_of("31-02-2026").ok().flatten(), None);
        assert_eq!(calendar_day_of("2026-11-30T20:00:00.000Z").ok().flatten().as_deref(), Some("2026-12-01"));
        assert_eq!(edd_days(Some(&json!("22-04-0026"))).ok().flatten(), None);
    }

    #[test]
    fn labels_read_loosely() {
        let r = read_label(&json!({ "status": true, "labelData": [{ "shipmentId": "S1", "labelURL": "https://x/l.pdf" }] })).ok();
        assert_eq!(r.and_then(|r| r.url).as_deref(), Some("https://x/l.pdf"));
        let r = read_label(&json!({ "status": true, "labelData": [{ "shipmentId": "S1", "label": "JVBERi0=" }] })).ok();
        assert_eq!(r.and_then(|r| r.pdf).as_deref(), Some(&b"%PDF-"[..]));
        let r = read_label(&json!({ "status": true, "remarks": "Label not ready", "labelData": [{ "shipmentId": "S1", "labelURL": "" }] })).ok();
        assert_eq!(r.map(|r| r.said).as_deref(), Some(r#"status true, "Label not ready", labelData: fields shipmentId, labelURL labelURL """#));
        let r = read_label(&json!({ "status": false, "labelData": [] })).ok();
        assert_eq!(r.map(|r| r.said).as_deref(), Some("status false, labelData [], fields status, labelData"));
    }

    #[test]
    fn shipment_matching() {
        let d = json!([
            { "shipment_id": "OLD", "awb": "", "shipment_status": "DEALLOCATED" },
            { "shipment_id": "NEW", "awb": "A1", "shipment_status": "READY_TO_SHIP" },
        ]);
        let list: Vec<&Value> = d.as_array().map(|a| a.iter().collect()).unwrap_or_default();
        let hit = shipment_for_awb(&list, "A1", false).ok().flatten();
        assert_eq!(hit.and_then(|h| h.get("shipment_id")).and_then(Value::as_str), Some("NEW"));
        assert!(shipment_for_awb(&list, "ZZ", false).ok().flatten().is_none());
    }
}
