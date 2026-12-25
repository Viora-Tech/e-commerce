//! RapidShyp (packages/shipping-rapidshyp): `validateConfig`, serviceability (`checkServiceability`,
//! `quoteRate`, `quoteOptions`, with the same in-flight sharing of identical asks), tracking
//! (`track`), `cancel` (De-allocate Shipment then Cancel Order, `./cancel`), `cancelPushedOrder`,
//! `ndrAction`, `getLabel` (Label PDF read loosely, `./label`, asked again after 1.5 s and 3 s),
//! `schedulePickup` (`./pickup`), `createReturnPickup` and `verifyCredentials`.
//!
//! Not ported (the flow hands back): `createShipment` (`./booking`: the wrapper, create_order +
//! approve + Track Order lookups with waits, order-id suffixes, `./existing`, the weight check),
//! and anything about money. A label download refused with a 4xx hands back too: courier_core's
//! refusal reader is private and `courier_fetch` gives text, not the PDF's bytes.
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
        matches!(method, "quoteRate" | "quoteOptions" | "openConnections" | "schedulePickup" | "getLabel" | "cancelPushedOrder" | "ndrAction" | "createReturnPickup")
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
