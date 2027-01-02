//! Shiprocket (packages/shipping-shiprocket): `validateConfig`, the token login, serviceability
//! (`checkServiceability`, `quoteRate`, `quoteOptions`), booking in one or two steps
//! (`pushOrder` + `createShipment`, with the label, the pickup at booking and the charge read
//! back), `cancelPushedOrder`, `createReturnPickup`, `track`, `cancel` (by AWB),
//! `schedulePickup`, `ndrAction` and `verifyCredentials`.
//!
//! Not ported (the trait default hands back): `getWalletBalance`, `actualCharge`,
//! `billedCharges` (money) and `parseWebhook`. Shiprocket has no `getLabel` / `trackMany`.
//!
//! The token is kept on the provider like TS keeps it on the instance (a provider lives for one
//! API call in both, and the 216 h refresh never comes due inside one). Answers are read with JS
//! semantics (`truthy`, `js_number`, `js_string`); a shape where TS would throw a TypeError, or
//! print a number Rust prints differently, hands back instead of guessing.

use super::courier_core::{courier_fetch, courier_json, enc, request, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS};
use super::courier_delhivery::{base_url_problem, courier_time_to_iso};
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::sync::{Mutex, OnceLock};

const ID: &str = "shiprocket";
const LABEL: &str = "Shiprocket";
const BASE_URL: &str = "https://apiv2.shiprocket.in/v1/external";
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "tracking", "webhook", "cancel", "ndr", "wallet", "reverse_pickup", "pickup_at_booking", "pickup"];
/// Shiprocket's stand-in box side when a parcel has no size.
const NO_BOX_CM: f64 = 10.0;
const GENERATE_PICKUP: &str = "/courier/generate/pickup";
const CANCEL_AWB_PATH: &str = "/orders/cancel/shipment/awbs";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[("email", false), ("password", true), ("pickupLocationName", false), ("originPincode", false), ("baseUrl", false), ("webhookSecret", true)],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct Shiprocket {
    email: String,
    password: String,
    pickup_location: String,
    base: String,
    /// `validateConfig` threw in TS (a setting that is not text, so `.trim()` failed): the
    /// provider could not be made there, so every call hands back here.
    broken: Option<String>,
    /// `this.token`: one login per provider.
    token: Mutex<Option<String>>,
}

// ---- JS semantics -------------------------------------------------------------------------------

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("shiprocket: {}", why.into()))
}

/// JS `\s`: Unicode White_Space without U+0085, plus U+FEFF.
fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

/// JS truthiness of a value read from JSON (`None` = undefined).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn nullish(v: Option<&Value>) -> bool {
    matches!(v, None | Some(Value::Null))
}

/// `a || b`.
fn or<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if truthy(a) {
        a
    } else {
        b
    }
}

/// `a ?? b`.
fn coalesce<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if nullish(a) {
        b
    } else {
        a
    }
}

/// `v.k`: a TypeError in TS when `v` is undefined or null.
fn prop<'a>(v: Option<&'a Value>, k: &str) -> CResult<Option<&'a Value>> {
    match v {
        None | Some(Value::Null) => Err(port(format!("reading {k} of null (a TypeError in TS)"))),
        Some(Value::Object(m)) => Ok(m.get(k)),
        Some(_) => Ok(None),
    }
}

/// `v?.k`.
fn oprop<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    match v {
        Some(Value::Object(m)) => m.get(k),
        _ => None,
    }
}

/// JS `StringToNumber`.
fn str_to_number(s: &str) -> CResult<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return Ok(0.0);
    }
    match t {
        "Infinity" | "+Infinity" => return Ok(f64::INFINITY),
        "-Infinity" => return Ok(f64::NEG_INFINITY),
        _ => {}
    }
    let radix = match t.get(..2) {
        Some("0x" | "0X") => Some(16),
        Some("0o" | "0O") => Some(8),
        Some("0b" | "0B") => Some(2),
        _ => None,
    };
    if let Some(r) = radix {
        let digits = &t[2..];
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(r)) {
            return Ok(f64::NAN);
        }
        return match u64::from_str_radix(digits, r) {
            Ok(n) if n <= (1u64 << 53) => Ok(n as f64),
            _ => Err(port("a big hex/octal/binary number")),
        };
    }
    static DEC: OnceLock<regex::Regex> = OnceLock::new();
    let re = DEC.get_or_init(|| regex::Regex::new(r"^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$").expect("number regex"));
    if !re.is_match(t) {
        return Ok(f64::NAN);
    }
    Ok(t.parse::<f64>().unwrap_or(f64::NAN))
}

/// JS `Number(v)` (`None` = undefined).
fn js_number(v: Option<&Value>) -> CResult<f64> {
    Ok(match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => str_to_number(s)?,
        Some(Value::Object(_)) => f64::NAN,
        // `Number([x])` is `Number(String([x]))`.
        Some(Value::Array(a)) => match a.as_slice() {
            [] => 0.0,
            [Value::Null] => 0.0,
            [Value::Bool(_) | Value::Object(_)] => f64::NAN,
            [one] => js_number(Some(one))?,
            _ => f64::NAN,
        },
    })
}

/// JS `String(n)`; hands back where JS writes an exponent.
fn num_str(n: f64) -> CResult<String> {
    if n.is_nan() {
        return Ok("NaN".into());
    }
    if n.is_infinite() {
        return Ok(if n > 0.0 { "Infinity" } else { "-Infinity" }.into());
    }
    if n == 0.0 {
        return Ok("0".into());
    }
    if n.abs() >= 1e-6 && n.abs() < 1e21 {
        // Rust's Display, like JS, prints the shortest digits that read back, with no exponent.
        return Ok(format!("{n}"));
    }
    Err(port("a number JS prints with an exponent"))
}

/// A JS number as `JSON.stringify` writes it (NaN and Infinity as null, whole numbers bare).
fn num_value(n: f64) -> CResult<Value> {
    if !n.is_finite() {
        return Ok(Value::Null);
    }
    if n == 0.0 {
        return Ok(json!(0));
    }
    if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 {
        return Ok(json!(n as i64));
    }
    if n.fract() == 0.0 || n.abs() < 1e-4 || n.abs() >= 1e15 {
        return Err(port("a number JSON.stringify may print differently"));
    }
    Ok(serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number))
}

/// JS `String(v)` / a template literal of a JSON value (`None` = undefined).
fn js_string(v: Option<&Value>) -> CResult<String> {
    match v {
        None => Ok("undefined".into()),
        Some(Value::Null) => Ok("null".into()),
        Some(Value::Bool(b)) => Ok(b.to_string()),
        Some(Value::Number(n)) => num_str(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => Ok(s.clone()),
        Some(_) => Err(port("String() of an object or list")),
    }
}

/// A value TS uses as text (`.trim()`, a message): a string, or hand back.
fn text_of(v: &Value, what: &str) -> CResult<String> {
    match v {
        Value::String(s) => Ok(s.clone()),
        _ => Err(port(format!("{what} is not text"))),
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

/// `Math.max(a, b)`.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// `n.toFixed(2)` for the parcel weight (never below 0.01, or NaN).
fn to_fixed2(x: f64) -> CResult<String> {
    if x.is_nan() {
        return Ok("NaN".into());
    }
    if !(0.0..1e21).contains(&x) {
        return Err(port("toFixed outside the plain range"));
    }
    // 80 places is the exact decimal value of any double >= 0.01; JS rounds a tie up.
    let exact = format!("{x:.80}");
    let (int, frac) = exact.split_once('.').unwrap_or((exact.as_str(), "0"));
    let frac = frac.as_bytes();
    let digit = |i: usize| u128::from(frac.get(i).map_or(0, |b| b - b'0'));
    let Ok(int) = int.parse::<u128>() else { return Err(port("toFixed integer part")) };
    let mut n = int * 100 + digit(0) * 10 + digit(1);
    if digit(2) >= 5 {
        n += 1;
    }
    Ok(format!("{}.{:02}", n / 100, n % 100))
}

/// `s.slice(0, n)` in UTF-16 units; hands back when the cut splits a surrogate pair.
fn slice16(s: &str, n: usize) -> CResult<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    let cut = &units[..n];
    if n > 0 && (0xD800..0xDC00).contains(&cut[n - 1]) {
        return Err(port("slice splits a character"));
    }
    Ok(String::from_utf16_lossy(cut))
}

/// `URLSearchParams` serialisation (application/x-www-form-urlencoded).
fn form_enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// A canonical array index, which JS objects list first, ascending.
fn index_key(k: &str) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || (k.len() > 1 && k.starts_with('0')) || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    k.parse::<u64>().ok().filter(|n| *n < u64::from(u32::MAX)).map(|n| n as u32)
}

/// `Object.values(v)[0]`, as far as `?.tracking_data` on it can tell (a string's first letter
/// has none, so it is undefined like an empty value list).
fn first_value(v: &Value) -> CResult<Option<&Value>> {
    match v {
        Value::Null => Err(port("Object.values(null) (a TypeError in TS)")),
        Value::Object(m) => {
            let idx = m.keys().filter_map(|k| index_key(k).map(|n| (n, k))).min_by_key(|x| x.0);
            Ok(match idx {
                Some((_, k)) => m.get(k),
                None => m.values().next(),
            })
        }
        Value::Array(a) => Ok(a.first()),
        _ => Ok(None),
    }
}

fn put(m: &mut Map<String, Value>, k: &str, v: Option<&Value>) {
    if let Some(v) = v {
        m.insert(k.into(), v.clone());
    }
}

/// `isValidPincode`: spaces and hyphens dropped, six digits, not starting with 0.
fn valid_pincode(s: Option<&str>) -> bool {
    let Some(s) = s else { return false };
    let cleaned: String = s.chars().filter(|c| !js_ws(*c) && *c != '-').collect();
    cleaned.len() == 6 && cleaned.bytes().all(|b| b.is_ascii_digit()) && !cleaned.starts_with('0')
}

fn email_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        let ws = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";
        regex::Regex::new(&format!(r"^[^{ws}@]+@[^{ws}@]+\.[^{ws}@]+$")).expect("email regex")
    })
}

// ---- Tracking -----------------------------------------------------------------------------------

/// `trackingDataOf`: GET /courier/track/awb/{awb} puts `tracking_data` at the top level; only the
/// bulk endpoint keys it by AWB, still read as a fallback (`rec[waybill]`, then the first value).
fn tracking_data_of<'a>(data: &'a Value, waybill: &str) -> CResult<Option<&'a Value>> {
    let of = |v: Option<&'a Value>| match v {
        Some(Value::Object(m)) => m.get("tracking_data"),
        _ => None,
    };
    let (top, keyed, first) = match data {
        Value::Object(m) => (m.get("tracking_data"), of(m.get(waybill)), of(first_value(data)?)),
        Value::Array(a) => (None, of(index_key(waybill).and_then(|i| a.get(i as usize))), of(a.first())),
        _ => (None, None, None),
    };
    let found = coalesce(coalesce(top, keyed), first);
    Ok(found.filter(|v| matches!(v, Value::Object(_) | Value::Array(_))))
}

/// The body of `track` after the fetch: Shiprocket's reply as our Tracking.
fn tracking_from(waybill: &str, data: &Value) -> CResult<Value> {
    let Some(entry) = tracking_data_of(data, waybill)? else {
        return Err(CourierErr::courier(Kind::BadResponse, ID, "Shiprocket has no record of this AWB."));
    };
    let entry = Some(entry);
    let scans = prop(entry, "shipment_track_activities")?;
    let has_scans = matches!(scans, Some(Value::Array(a)) if !a.is_empty());
    let no_track = matches!(prop(entry, "track_status")?, Some(Value::Number(n)) if n.as_f64() == Some(0.0));
    let error = prop(entry, "error")?;
    if no_track || (!has_scans && truthy(error)) {
        // "Aahh! There is no activities found in our DB..." or "Ohh! AWB has been cancelled."
        let said = match error {
            Some(Value::String(e)) => js_trim(e),
            _ => "",
        };
        let message = if said.is_empty() {
            "Shiprocket has no tracking scans for this AWB yet.".to_string()
        } else if said.encode_utf16().count() > NO_TRACK_MESSAGE_MAX {
            format!("{}\u{2026}", slice16(said, NO_TRACK_MESSAGE_MAX - 1)?)
        } else {
            said.to_string()
        };
        return Err(CourierErr::courier(Kind::BadResponse, ID, message));
    }
    let mut events: Vec<(String, Value)> = Vec::new();
    match scans {
        None | Some(Value::Null) => {}
        Some(Value::Array(acts)) => {
            for s in acts {
                let date = match prop(Some(s), "date")? {
                    None | Some(Value::Null) => None,
                    Some(Value::String(d)) => Some(d.as_str()),
                    Some(_) => return Err(port("scan date is not text (a TypeError in TS)")),
                };
                // India time with no offset; an unreadable date sorts first.
                let at = courier_time_to_iso(date)?.unwrap_or_else(|| "1970-01-01T00:00:00.000Z".to_string());
                let st = s.get("status");
                // Shiprocket's own word for the scan; `status` is often a courier code.
                let label = s.get("sr-status-label").filter(|l| matches!(l, Value::String(t) if !t.is_empty() && t != "NA"));
                let mut ev = Map::new();
                ev.insert("at".into(), json!(at));
                ev.insert("status".into(), json!(map_status(label.or(st))?));
                let empty = json!("");
                ev.insert("description".into(), or(or(s.get("activity"), st), Some(&empty)).cloned().unwrap_or(empty.clone()));
                put(&mut ev, "location", s.get("location"));
                events.push((at, Value::Object(ev)));
            }
        }
        Some(_) => return Err(port("shipment_track_activities is not a list")),
    }
    events.sort_by(|a, b| a.0.cmp(&b.0));
    // `current_status` lives on `shipment_track[0]`; tracking_data's own is the fallback.
    let first = match prop(entry, "shipment_track")? {
        Some(Value::Array(a)) => a.first(),
        _ => None,
    };
    let mut out = Map::new();
    out.insert("waybill".into(), json!(waybill));
    out.insert("status".into(), json!(map_status(or(oprop(first, "current_status"), prop(entry, "current_status")?))?));
    out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.1).collect()));
    put(&mut out, "trackingUrl", prop(entry, "track_url")?);
    match prop(entry, "etd")? {
        None | Some(Value::Null) => {}
        Some(Value::String(e)) => {
            out.insert("expectedDate".into(), json!(slice16(e, 10)?));
        }
        Some(_) => return Err(port("etd is not text")),
    }
    Ok(Value::Object(out))
}

const NO_TRACK_MESSAGE_MAX: usize = 200;

// ---- validateConfig -----------------------------------------------------------------------------

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let get = |k: &str| match raw {
        Value::Object(m) => m.get(k),
        _ => None,
    };
    let not_text = |k: &str| get(k).is_some_and(|v| !v.is_string() && !v.is_null());
    let s = |k: &str| get(k).and_then(Value::as_str);
    let t = |k: &str| s(k).map(js_trim);
    let broken = |why: String| -> Result<Box<dyn Courier>, Vec<String>> {
        Ok(Box::new(Shiprocket { email: String::new(), password: String::new(), pickup_location: String::new(), base: BASE_URL.into(), broken: Some(why), token: Mutex::new(None) }))
    };
    if let Some(k) = ["email", "password", "pickupLocationName", "originPincode", "baseUrl"].into_iter().find(|k| not_text(*k)) {
        return broken(format!("shiprocket settings: {k} is not text (validateConfig throws in TS)"));
    }
    let mut errors = Vec::new();
    match t("email") {
        Some(e) if !e.is_empty() && email_re().is_match(e) => {}
        _ => errors.push("a valid API user email is required".to_string()),
    }
    if t("password").is_none_or(str::is_empty) {
        errors.push("password is required".into());
    }
    if t("pickupLocationName").is_none_or(str::is_empty) {
        errors.push("pickup location nickname is required".into());
    }
    if !valid_pincode(t("originPincode")) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["shiprocket.in"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    if not_text("webhookSecret") {
        return broken("shiprocket settings: webhookSecret is not text (validateConfig throws in TS)".into());
    }
    let base = t("baseUrl").filter(|b| !b.is_empty()).unwrap_or(BASE_URL);
    Ok(Box::new(Shiprocket {
        email: t("email").unwrap_or("").to_string(),
        password: s("password").unwrap_or("").to_string(),
        pickup_location: t("pickupLocationName").unwrap_or("").to_string(),
        base: base.trim_end_matches('/').to_string(),
        broken: None,
        token: Mutex::new(None),
    }))
}

// ---- Status -------------------------------------------------------------------------------------

/// `/\blost\b/` (JS `\b` is ASCII-only).
fn has_word_lost(text: &str) -> bool {
    let word = |b: Option<&u8>| b.is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_');
    let bytes = text.as_bytes();
    text.match_indices("lost").any(|(i, _)| !word(i.checked_sub(1).and_then(|j| bytes.get(j))) && !word(bytes.get(i + 4)))
}

/// `/(^|[^a-z0-9])rto([^a-z0-9]|$)/`: "rto" as a word ("RTO Initiated", "rto_ofd"), never inside
/// another word.
fn has_word_rto(text: &str) -> bool {
    let sep = |b: Option<&u8>| !b.is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    let bytes = text.as_bytes();
    text.match_indices("rto").any(|(i, _)| sep(i.checked_sub(1).and_then(|j| bytes.get(j))) && sep(bytes.get(i + 3)))
}

/// `mapShiprocketStatus`.
fn map_status(status: Option<&Value>) -> CResult<&'static str> {
    let text = match status {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.to_lowercase(),
        Some(_) => return Err(port("tracking status is not text")),
    };
    // Before "delivered": "RTO Delivered" is a return, "UNDELIVERED" a failed attempt (NDR).
    Ok(if has_word_lost(&text) {
        "lost"
    } else if has_word_rto(&text) || text.contains("returned") {
        "rto"
    } else if text.contains("undelivered") || text.contains("not delivered") {
        "in_transit"
    } else if text.contains("delivered") {
        "delivered"
    } else if text.contains("cancel") {
        "cancelled"
    } else if text.contains("out for delivery") {
        "out_for_delivery"
    } else if text.contains("pickup generated") || text.contains("manifest") || text.contains("label") {
        "created"
    } else if text.contains("picked up") || text.contains("pickup complete") {
        "picked_up"
    } else {
        "in_transit"
    })
}

// ---- Payload builders ---------------------------------------------------------------------------

/// `courierOrderRef(input)`.
fn order_ref(input: &Value) -> CResult<String> {
    let on = js_string(input.get("orderNumber"))?;
    let used: Vec<&str> = match input.get("usedOrderRefs") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect(),
        Some(_) => return Err(port("usedOrderRefs is not a list")),
    };
    let sn = coalesce(input.get("shipmentNumber"), None);
    let start = if sn.is_none() { 1.0 } else { js_number(sn)?.floor() };
    let mut n = js_max(1.0, start);
    loop {
        let r = if n == 1.0 { on.clone() } else { format!("{on}-{}", num_str(n - 1.0)?) };
        if !used.contains(&r.as_str()) {
            return Ok(r);
        }
        if n + 1.0 == n || n.is_nan() {
            return Err(port("order ref loop would not end"));
        }
        n += 1.0;
    }
}

/// `rupees(paise)`: `Math.round(paise) / 100`.
fn rupees(paise: f64) -> f64 {
    js_round(paise) / 100.0
}

/// The `order_items` both payloads send.
fn order_items(lines: Option<&Value>) -> CResult<Value> {
    let Some(Value::Array(lines)) = lines else { return Err(port("lines is not a list")) };
    let mut out = Vec::new();
    for l in lines {
        let title = match prop(Some(l), "title")? {
            Some(Value::String(s)) => s.clone(),
            _ => return Err(port("a line title is not text")),
        };
        let name = slice16(&title, 250)?;
        let mut sku = String::new();
        let mut in_ws = false;
        for c in slice16(&title, 50)?.chars() {
            if js_ws(c) {
                if !in_ws {
                    sku.push('-');
                }
                in_ws = true;
            } else {
                sku.push(c);
                in_ws = false;
            }
        }
        let sku = sku.to_lowercase();
        let mut item = Map::new();
        item.insert("name".into(), json!(name));
        item.insert("sku".into(), json!(if sku.is_empty() { "item".to_string() } else { sku }));
        put(&mut item, "units", l.get("quantity"));
        item.insert("selling_price".into(), num_value(rupees(js_number(l.get("unitPricePaise"))?))?);
        out.push(Value::Object(item));
    }
    Ok(Value::Array(out))
}

/// `boxCm(dimensionsCm)`, inserted as `length`, `breadth`, `height`.
fn put_box(m: &mut Map<String, Value>, dims: Option<&Value>) -> CResult<()> {
    for (key, from) in [("length", "length"), ("breadth", "width"), ("height", "height")] {
        let cm = oprop(dims, from);
        let n = js_number(cm)?;
        let side = if truthy(cm) && n > 0.0 { js_round(n * 100.0) / 100.0 } else { NO_BOX_CM };
        m.insert(key.into(), num_value(side)?);
    }
    Ok(())
}

/// `weight: Math.max(input.weightGrams, 1) / 1000`.
fn weight_kg(input: &Value) -> CResult<Value> {
    num_value(js_max(js_number(input.get("weightGrams"))?, 1.0) / 1000.0)
}

/// `orderAmounts(input)` (`./amounts`).
fn put_amounts(m: &mut Map<String, Value>, input: &Value) -> CResult<()> {
    let Some(Value::Array(lines)) = input.get("lines") else { return Err(port("lines is not a list")) };
    let mut items = 0.0;
    for l in lines {
        items += js_round(js_number(prop(Some(l), "unitPricePaise")?)?) * js_number(l.get("quantity"))?;
    }
    let value = js_max(js_round(js_number(input.get("valuePaise"))?), 0.0);
    let cod = input.get("paymentMode") == Some(&json!("cod"));
    let collect = if cod { js_max(js_round(js_number(input.get("codAmountPaise"))?), 0.0) } else { value };
    m.insert("sub_total".into(), num_value(rupees(items))?);
    m.insert("shipping_charges".into(), num_value(rupees(js_max(value - items, 0.0)))?);
    m.insert("transaction_charges".into(), num_value(rupees(js_max(collect - value, 0.0)))?);
    m.insert("total_discount".into(), num_value(rupees(js_max(items - value, 0.0) + js_max(value - collect, 0.0)))?);
    Ok(())
}

fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// `{ shipment_id, courier_id? }` and friends: a JSON number from `Number(v)`.
fn number_of(v: Option<&Value>) -> CResult<Value> {
    num_value(js_number(v)?)
}

/// The refusal message tail: `${a || fallback}`.
fn said_or(v: Option<&Value>, fallback: &str) -> CResult<String> {
    if truthy(v) {
        js_string(v)
    } else {
        Ok(fallback.to_string())
    }
}

fn rejected(message: String) -> CourierErr {
    CourierErr::courier(Kind::Rejected, ID, message)
}

// ---- Provider -----------------------------------------------------------------------------------

impl Shiprocket {
    fn ready(&self) -> CResult<()> {
        match &self.broken {
            Some(why) => Err(CourierErr::port(why.clone())),
            None => Ok(()),
        }
    }

    /// `authToken`: logs in once per provider.
    async fn token(&self) -> CResult<String> {
        if let Some(t) = self.token.lock().ok().and_then(|g| g.clone()) {
            return Ok(t);
        }
        let mut login = Map::new();
        login.insert("email".into(), json!(self.email));
        login.insert("password".into(), json!(self.password));
        let req = request(Method::POST, &format!("{}/auth/login", self.base))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .body(Value::Object(login).to_string());
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        let body = courier_json(ID, &r.text)?;
        let token = prop(Some(&body), "token")?;
        if !truthy(token) {
            // `new CourierError(.., body.message || ..)`: Error turns a non-text message into text.
            let message = said_or(oprop(Some(&body), "message"), "Shiprocket did not return a token.")?;
            return Err(CourierErr::courier(Kind::Auth, ID, message));
        }
        let t = js_string(token)?;
        if let Ok(mut g) = self.token.lock() {
            *g = Some(t.clone());
        }
        Ok(t)
    }

    async fn get_json(&self, path: &str) -> CResult<Value> {
        let token = self.token().await?;
        let req = request(Method::GET, &format!("{}{path}", self.base)).header("Authorization", format!("Bearer {token}")).header("Accept", "application/json");
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    async fn post_json(&self, path: &str, body: &Value) -> CResult<Value> {
        let token = self.token().await?;
        let req = request(Method::POST, &format!("{}{path}", self.base))
            .header("Authorization", format!("Bearer {token}"))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .body(body.to_string());
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    /// `serviceability(query)`: the couriers Shiprocket offers on the route.
    async fn serviceability(&self, q: &Value, declared_paise: Option<f64>, cod: bool) -> CResult<Vec<Map<String, Value>>> {
        let w = q.get("weightGrams");
        let grams = if nullish(w) { 500.0 } else { js_number(w)? };
        let kg = to_fixed2(js_max(grams / 1000.0, 0.01))?;
        let mut params = vec![
            ("pickup_postcode", js_string(q.get("originPincode"))?),
            ("delivery_postcode", js_string(q.get("destinationPincode"))?),
            ("weight", kg),
            ("cod", if cod { "1" } else { "0" }.to_string()),
        ];
        if let Some(p) = declared_paise {
            params.push(("declared_value", num_str(js_round(p / 100.0))?));
        }
        let qs: Vec<String> = params.iter().map(|(k, v)| format!("{}={}", form_enc(k), form_enc(v))).collect();
        let data = self.get_json(&format!("/courier/serviceability/?{}", qs.join("&"))).await?;
        match oprop(prop(Some(&data), "data")?, "available_courier_companies") {
            None | Some(Value::Null) => Ok(vec![]),
            Some(Value::Array(a)) => a
                .iter()
                .map(|c| match c {
                    Value::Object(m) => Ok(m.clone()),
                    _ => Err(port("a serviceable courier is not an object")),
                })
                .collect(),
            Some(_) => Err(port("available_courier_companies is not a list")),
        }
    }

    /// The RateQuery's declared value as `serviceability` reads it (`if (declaredValuePaise)`).
    fn rate_declared(q: &Value) -> CResult<Option<f64>> {
        let d = q.get("declaredValuePaise");
        Ok(if truthy(d) { Some(js_number(d)?) } else { None })
    }

    /// `buildOrderPayload(input)`.
    fn order_payload(&self, input: &Value) -> CResult<Value> {
        let to = prop(Some(input), "to")?;
        let f = |k: &str| prop(to, k);
        let mut m = Map::new();
        m.insert("order_id".into(), json!(order_ref(input)?));
        let now = now_iso();
        m.insert("order_date".into(), json!(now[..19].replace('T', " ")));
        let pickup = input.get("pickupLocationName");
        m.insert("pickup_location".into(), if truthy(pickup) { pickup.cloned().unwrap_or(Value::Null) } else { json!(self.pickup_location) });
        put(&mut m, "billing_customer_name", f("name")?);
        m.insert("billing_last_name".into(), json!(""));
        put(&mut m, "billing_address", f("line1")?);
        m.insert("billing_address_2".into(), coalesce(f("line2")?, None).cloned().unwrap_or(json!("")));
        put(&mut m, "billing_city", f("city")?);
        put(&mut m, "billing_pincode", f("pincode")?);
        put(&mut m, "billing_state", f("state")?);
        let country = f("country")?;
        m.insert("billing_country".into(), if truthy(country) { country.cloned().unwrap_or(Value::Null) } else { json!("India") });
        m.insert("billing_email".into(), json!("orders@example.com"));
        put(&mut m, "billing_phone", f("phone")?);
        m.insert("shipping_is_billing".into(), json!(true));
        m.insert("order_items".into(), order_items(input.get("lines"))?);
        let cod = input.get("paymentMode") == Some(&json!("cod"));
        m.insert("payment_method".into(), json!(if cod { "COD" } else { "Prepaid" }));
        put_amounts(&mut m, input)?;
        put_box(&mut m, input.get("dimensionsCm"))?;
        m.insert("weight".into(), weight_kg(input)?);
        Ok(Value::Object(m))
    }

    /// `buildReturnPayload(input)`.
    fn return_payload(input: &Value) -> CResult<Value> {
        let from = prop(Some(input), "from")?;
        let to = prop(Some(input), "to")?;
        let mut m = Map::new();
        put(&mut m, "order_id", input.get("reference"));
        m.insert("order_date".into(), json!(now_iso()[..10].to_string()));
        put(&mut m, "pickup_customer_name", prop(from, "name")?);
        m.insert("pickup_last_name".into(), json!(""));
        put(&mut m, "pickup_address", prop(from, "line1")?);
        m.insert("pickup_address_2".into(), coalesce(prop(from, "line2")?, None).cloned().unwrap_or(json!("")));
        put(&mut m, "pickup_city", prop(from, "city")?);
        put(&mut m, "pickup_state", prop(from, "state")?);
        m.insert("pickup_country".into(), json!("India"));
        put(&mut m, "pickup_pincode", prop(from, "pincode")?);
        m.insert("pickup_email".into(), json!("orders@example.com"));
        put(&mut m, "pickup_phone", prop(from, "phone")?);
        put(&mut m, "shipping_customer_name", prop(to, "name")?);
        m.insert("shipping_last_name".into(), json!(""));
        put(&mut m, "shipping_address", prop(to, "line1")?);
        m.insert("shipping_address_2".into(), coalesce(prop(to, "line2")?, None).cloned().unwrap_or(json!("")));
        put(&mut m, "shipping_city", prop(to, "city")?);
        put(&mut m, "shipping_state", prop(to, "state")?);
        m.insert("shipping_country".into(), json!("India"));
        put(&mut m, "shipping_pincode", prop(to, "pincode")?);
        put(&mut m, "shipping_phone", prop(to, "phone")?);
        m.insert("order_items".into(), order_items(input.get("lines"))?);
        m.insert("payment_method".into(), json!("Prepaid"));
        m.insert("sub_total".into(), num_value(rupees(js_number(input.get("valuePaise"))?))?);
        put_box(&mut m, input.get("dimensionsCm"))?;
        m.insert("weight".into(), weight_kg(input)?);
        Ok(Value::Object(m))
    }

    /// `createOrder(input)`: the order answer (an object with a truthy `shipment_id`).
    async fn create_order(&self, input: &Value) -> CResult<Value> {
        let order = self.post_json("/orders/create/adhoc", &self.order_payload(input)?).await?;
        if !truthy(prop(Some(&order), "shipment_id")?) {
            return Err(rejected(format!("Shiprocket rejected the order: {}", said_or(order.get("message"), "no detail returned")?)));
        }
        Ok(order)
    }

    /// `pickupAtBooking(post, shipmentId)`: any refusal or error leaves it to Create pickup.
    async fn pickup_at_booking(&self, shipment_id: &Value) -> CResult<bool> {
        let body = json!({ "shipment_id": [number_of(Some(shipment_id))?] });
        match self.post_json(GENERATE_PICKUP, &body).await {
            Ok(r) => Ok(js_number(oprop(Some(&r), "pickup_status"))? == 1.0),
            Err(CourierErr::Port(why)) => Err(CourierErr::Port(why)),
            Err(_) => Ok(false),
        }
    }

    /// `bookedCharge(get, orderId)`: never fails the booking.
    async fn booked_charge(&self, order_id: Option<&Value>) -> CResult<Option<f64>> {
        let id = js_number(order_id)?;
        if !(id.is_finite() && id.fract() == 0.0 && id > 0.0) {
            return Ok(None);
        }
        let answer = match self.get_json(&format!("/orders/show/{}", num_str(id)?)).await {
            Ok(a) => Some(a),
            Err(CourierErr::Port(why)) => return Err(CourierErr::Port(why)),
            Err(_) => None,
        };
        let c = oprop(oprop(oprop(answer.as_ref(), "data"), "awb_data"), "charges");
        let paise = |v: Option<&Value>| -> CResult<f64> {
            let n = js_number(v)?;
            Ok(if n.is_finite() && n > 0.0 { js_round(n * 100.0) } else { 0.0 })
        };
        let mut freight = paise(oprop(c, "freight_charges"))?;
        if freight == 0.0 {
            freight = paise(oprop(c, "applied_weight_amount"))?;
        }
        Ok((freight > 0.0).then_some(freight + paise(oprop(c, "cod_charges"))?).filter(|x| *x != 0.0))
    }

    /// `assign.response?.data?.awb_code`, the assign answer read as TS reads it.
    fn awb_of(assign: &Value) -> CResult<Option<&Value>> {
        Ok(oprop(oprop(prop(Some(assign), "response")?, "data"), "awb_code"))
    }
}

/// `bookedService(data)`.
fn booked_service(data: Option<&Value>) -> CResult<Option<Value>> {
    let idv = oprop(data, "courier_company_id");
    let id = if nullish(idv) { String::new() } else { js_trim(&js_string(idv)?).to_string() };
    let label = match oprop(data, "courier_name") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => js_trim(s).to_string(),
        Some(_) => return Err(port("courier_name is not text (a TypeError in TS)")),
    };
    if id.is_empty() && label.is_empty() {
        return Ok(None);
    }
    let mut m = Map::new();
    if !id.is_empty() {
        m.insert("id".into(), json!(id));
    }
    if !label.is_empty() {
        m.insert("label".into(), json!(label));
    }
    Ok(Some(Value::Object(m)))
}

/// `hasErrors(errors)` (`./cancel`).
fn has_errors(e: Option<&Value>) -> bool {
    match e {
        None | Some(Value::Null) => false,
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(m)) => !m.is_empty(),
        Some(_) => true,
    }
}

/// `cancelRefusal(body)`: why a 2xx cancel answer is still a refusal.
fn cancel_refusal(body: &Value) -> CResult<Option<String>> {
    let Value::Object(m) = body else { return Ok(None) };
    let status_failed = matches!(m.get("status_code"), Some(Value::Number(n)) if n.as_f64().is_some_and(|f| f >= 400.0));
    if !status_failed && !has_errors(m.get("errors")) {
        return Ok(None);
    }
    if truthy(m.get("message")) {
        return m.get("message").map(|v| text_of(v, "cancel message")).transpose();
    }
    if let Some(Value::String(e)) = m.get("errors") {
        return Ok(Some(e.clone()));
    }
    Ok(Some("no detail returned".into()))
}

impl Courier for Shiprocket {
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
        matches!(
            method,
            "quoteRate"
                | "quoteOptions"
                | "pushOrder"
                | "cancelPushedOrder"
                | "schedulePickup"
                | "ndrAction"
                | "actualCharge"
                | "billedCharges"
                | "getWalletBalance"
                | "createReturnPickup"
                | "parseWebhook"
        )
    }

    /// `getWalletBalance` (money helper, round 15): `Number(data.balance_amount)` rupees, rounded
    /// to paise; not a number is a `bad_response`.
    fn get_wallet_balance(&self) -> Fut<'_, i64> {
        Box::pin(async move {
            self.ready()?;
            let data = self.get_json("/account/details/wallet-balance").await?;
            let n = match data.pointer("/data/balance_amount") {
                Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
                Some(Value::String(t)) => super::kit_writes_money2::js_number(t),
                Some(Value::Bool(b)) => f64::from(u8::from(*b)),
                Some(Value::Null) => 0.0,
                _ => f64::NAN,
            };
            if !n.is_finite() {
                return Err(CourierErr::courier(Kind::BadResponse, ID, "Shiprocket did not return a wallet balance."));
            }
            Ok((n * 100.0 + 0.5).floor() as i64)
        })
    }

    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            let dv = q.get("declaredValue");
            let declared = if truthy(dv) {
                let p = js_number(dv)? * 100.0;
                (p != 0.0 && !p.is_nan()).then_some(p)
            } else {
                None
            };
            let couriers = self.serviceability(q, declared, false).await?;
            let mut out = Map::new();
            out.insert("provider".into(), json!(ID));
            if couriers.is_empty() {
                out.insert("serviceable".into(), json!(false));
                out.insert("codAvailable".into(), json!(false));
                out.insert("prepaidAvailable".into(), json!(false));
                out.insert("minTransitDays".into(), Value::Null);
                out.insert("maxTransitDays".into(), Value::Null);
                out.insert("reason".into(), json!("No Shiprocket courier services this route."));
                return Ok(Value::Object(out));
            }
            let mut days = Vec::new();
            let mut cod = false;
            for c in &couriers {
                let n = js_number(c.get("estimated_delivery_days"))?;
                if n.is_finite() && n > 0.0 {
                    days.push(n);
                }
                cod = cod || js_number(c.get("cod"))? == 1.0 || c.get("cod") == Some(&json!("1"));
            }
            let min = days.iter().copied().reduce(f64::min);
            let max = days.iter().copied().reduce(f64::max);
            out.insert("serviceable".into(), json!(true));
            out.insert("codAvailable".into(), json!(cod));
            out.insert("prepaidAvailable".into(), json!(true));
            out.insert("minTransitDays".into(), min.map(num_value).transpose()?.unwrap_or(Value::Null));
            out.insert("maxTransitDays".into(), max.map(num_value).transpose()?.unwrap_or(Value::Null));
            out.insert("reason".into(), Value::Null);
            Ok(Value::Object(out))
        })
    }

    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            self.ready()?;
            let cod = q.get("paymentMode") == Some(&json!("cod"));
            let couriers = self.serviceability(q, Self::rate_declared(q)?, cod).await?;
            let price_of = |c: &Map<String, Value>| js_number(coalesce(c.get("rate"), c.get("freight_charge")));
            let Some(first) = couriers.first() else { return Ok(None) };
            let mut cheapest = first;
            for c in &couriers[1..] {
                let price = price_of(c)?;
                let min = price_of(cheapest)?;
                if price.is_finite() && (!min.is_finite() || price < min) {
                    cheapest = c;
                }
            }
            let price = price_of(cheapest)?;
            if !price.is_finite() {
                return Ok(None);
            }
            let days = js_number(cheapest.get("estimated_delivery_days"))?;
            let d = if days.is_finite() && days > 0.0 { num_value(days)? } else { Value::Null };
            let mut out = Map::new();
            out.insert("pricePaise".into(), num_value(js_round(price * 100.0))?);
            out.insert("minTransitDays".into(), d.clone());
            out.insert("maxTransitDays".into(), d);
            Ok(Some(Value::Object(out)))
        })
    }

    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(async move {
            self.ready()?;
            let cod = q.get("paymentMode") == Some(&json!("cod"));
            let couriers = self.serviceability(q, Self::rate_declared(q)?, cod).await?;
            let to_paise = |v: Option<&Value>| -> CResult<f64> {
                let n = js_number(v)?;
                Ok(if n.is_finite() && n > 0.0 { js_round(n * 100.0) } else { 0.0 })
            };
            let mut out = Vec::new();
            for c in &couriers {
                let price = to_paise(coalesce(c.get("rate"), c.get("freight_charge")))?;
                let idv = c.get("courier_company_id");
                let id = if nullish(idv) { String::new() } else { js_string(idv)? };
                if id.is_empty() || price == 0.0 {
                    continue;
                }
                let days = js_number(c.get("estimated_delivery_days"))?;
                let weight = js_number(c.get("charge_weight"))?;
                let name = match c.get("courier_name") {
                    None | Some(Value::Null) => json!("Shiprocket courier"),
                    Some(v) => v.clone(),
                };
                let d = if days.is_finite() && days > 0.0 { num_value(days)? } else { Value::Null };
                let mut charges = Vec::new();
                for (kind, key) in [("freight", "freight_charge"), ("cod", "cod_charges"), ("insurance", "coverage_charges"), ("other", "other_charges")] {
                    let p = to_paise(c.get(key))?;
                    if p > 0.0 {
                        charges.push(json!({ "kind": kind, "pricePaise": num_value(p)? }));
                    }
                }
                let mut o = Map::new();
                o.insert("serviceId".into(), json!(id));
                o.insert("serviceLabel".into(), name.clone());
                o.insert("carrier".into(), name);
                o.insert("pricePaise".into(), num_value(price)?);
                o.insert("minTransitDays".into(), d.clone());
                o.insert("maxTransitDays".into(), d);
                o.insert("codAvailable".into(), json!(js_number(c.get("cod"))? == 1.0 || c.get("cod") == Some(&json!("1"))));
                o.insert("charges".into(), Value::Array(charges));
                o.insert(
                    "chargeableWeightGrams".into(),
                    if weight.is_finite() && weight > 0.0 { num_value(js_round(weight * 1000.0))? } else { Value::Null },
                );
                out.push(Value::Object(o));
            }
            Ok(out)
        })
    }

    fn push_order<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            let order = self.create_order(input).await?;
            let mut out = Map::new();
            out.insert("externalOrderId".into(), json!(js_string(coalesce(order.get("order_id"), input.get("orderId")))?));
            out.insert("externalShipmentId".into(), json!(js_string(order.get("shipment_id"))?));
            Ok(Value::Object(out))
        })
    }

    fn cancel_pushed_order<'a>(&'a self, pushed: &'a Value) -> Fut<'a, ()> {
        Box::pin(async move {
            self.ready()?;
            let id = js_number(prop(Some(pushed), "externalOrderId")?)?;
            if !id.is_finite() {
                return Err(rejected("No Shiprocket order id to cancel.".into()));
            }
            self.post_json("/orders/cancel", &json!({ "ids": [num_value(id)?] })).await?;
            Ok(())
        })
    }

    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            // Sent here earlier as a pending order: book that one, not a second copy.
            let pushed = input.get("pushed");
            let pushed_sid = oprop(pushed, "externalShipmentId");
            let (order_id, shipment_id): (Option<Value>, Value) = if truthy(pushed_sid) {
                let sid = js_number(pushed_sid)?;
                if !sid.is_finite() {
                    // TS would send NaN (null in JSON) and keep "NaN" as the shipment id.
                    return Err(port("pushed shipment id is not a number"));
                }
                (prop(pushed, "externalOrderId")?.cloned(), num_value(sid)?)
            } else {
                let order = self.create_order(input).await?;
                (order.get("order_id").cloned(), order.get("shipment_id").cloned().unwrap_or(Value::Null))
            };

            let mut assign_body = Map::new();
            assign_body.insert("shipment_id".into(), shipment_id.clone());
            let service = input.get("serviceId");
            if truthy(service) {
                assign_body.insert("courier_id".into(), number_of(service)?);
            }
            let assign = self.post_json("/courier/assign/awb", &Value::Object(assign_body)).await?;
            let awb = Self::awb_of(&assign)?.cloned();
            if !truthy(awb.as_ref()) {
                return Err(rejected(format!("Shiprocket did not assign an AWB: {}", said_or(assign.get("message"), "no detail returned")?)));
            }

            // The label can fail on its own (still processing); the booking stands either way.
            let label_url: Option<Value> = match self.post_json("/courier/generate/label", &json!({ "shipment_id": [shipment_id.clone()] })).await {
                Ok(Value::Null) => None,
                Ok(label) => or(label.get("label_url"), oprop(label.get("response"), "label_url")).cloned(),
                Err(CourierErr::Port(why)) => return Err(CourierErr::Port(why)),
                Err(_) => None,
            };

            let pickup_scheduled = self.pickup_at_booking(&shipment_id).await?;
            let service = booked_service(oprop(assign.get("response"), "data"))?;
            let charge = self.booked_charge(order_id.as_ref()).await?;

            let mut out = Map::new();
            out.insert("waybill".into(), awb.unwrap_or(Value::Null));
            out.insert("providerRef".into(), json!(js_string(Some(&shipment_id))?));
            if let Some(u) = label_url {
                out.insert("labelUrl".into(), u);
            }
            if let Some(s) = service {
                out.insert("bookedService".into(), s);
            }
            if let Some(c) = charge {
                out.insert("chargePaise".into(), num_value(c)?);
            }
            if pickup_scheduled {
                out.insert("pickupScheduled".into(), json!(true));
            }
            Ok(Value::Object(out))
        })
    }

    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            let order = self.post_json("/orders/create/return", &Self::return_payload(input)?).await?;
            let shipment_id = prop(Some(&order), "shipment_id")?.cloned();
            if !truthy(shipment_id.as_ref()) {
                return Err(rejected(format!("Shiprocket rejected the return: {}", said_or(order.get("message"), "no detail returned")?)));
            }
            let shipment_id = shipment_id.unwrap_or(Value::Null);
            let assign = self.post_json("/courier/assign/awb", &json!({ "shipment_id": shipment_id.clone(), "is_return": 1 })).await?;
            let awb = Self::awb_of(&assign)?.cloned();
            if !truthy(awb.as_ref()) {
                return Err(rejected(format!(
                    "Shiprocket created the return but did not assign a courier: {}",
                    said_or(assign.get("message"), "assign one in Shiprocket under Returns")?
                )));
            }
            let mut out = Map::new();
            out.insert("waybill".into(), awb.unwrap_or(Value::Null));
            out.insert("providerRef".into(), json!(js_string(Some(&shipment_id))?));
            Ok(Value::Object(out))
        })
    }

    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            let data = self.get_json(&format!("/courier/track/awb/{}", enc(waybill))).await?;
            tracking_from(waybill, &data)
        })
    }

    fn cancel<'a>(&'a self, waybill: &'a str, cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move {
            self.ready()?;
            let from_ref = oprop(cref, "waybill");
            let awb = if truthy(from_ref) { js_trim(&text_of(from_ref.unwrap_or(&Value::Null), "cancel ref waybill")?).to_string() } else { js_trim(waybill).to_string() };
            if awb.is_empty() {
                return Err(rejected("No AWB to cancel.".into()));
            }
            let refused = |reason: String, status: Option<u16>| CourierErr::Courier {
                kind: Kind::Rejected,
                provider: ID.to_string(),
                message: format!("Shiprocket did not cancel AWB {awb}: {reason}"),
                status,
                detail: None,
                reason: Some(reason),
            };
            let result = match self.post_json(CANCEL_AWB_PATH, &json!({ "awbs": [awb] })).await {
                Ok(r) => r,
                // A 4xx other than auth and rate limits is Shiprocket refusing this cancel.
                Err(CourierErr::Courier { kind: Kind::Unavailable, status: Some(s), reason, .. }) if (400..500).contains(&s) => {
                    let why = reason.filter(|r| !r.is_empty()).unwrap_or_else(|| format!("HTTP {s}"));
                    return Err(refused(why, Some(s)));
                }
                Err(e) => return Err(e),
            };
            match cancel_refusal(&result)? {
                Some(why) if !why.is_empty() => Err(refused(why, None)),
                _ => Ok(()),
            }
        })
    }

    fn schedule_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            let parcels: &[Value] = match input.get("parcels") {
                None | Some(Value::Null) => &[],
                Some(Value::Array(a)) => a.as_slice(),
                Some(_) => return Err(port("parcels is not a list")),
            };
            let mut missing = Vec::new();
            for p in parcels {
                let r = prop(Some(p), "providerRef")?;
                if !js_number(r)?.is_finite() || !truthy(r) {
                    missing.push(p);
                }
            }
            if parcels.is_empty() || !missing.is_empty() {
                let message = if missing.is_empty() {
                    "Pick the parcels to be picked up.".to_string()
                } else {
                    let awbs: Vec<String> = missing.iter().map(|p| if nullish(p.get("waybill")) { Ok(String::new()) } else { js_string(p.get("waybill")) }).collect::<CResult<_>>()?;
                    format!("Shiprocket's shipment number is missing for AWB {}. Ask for the pickup on Shiprocket's panel.", awbs.join(", "))
                };
                return Err(rejected(message));
            }
            let ids: Vec<Value> = parcels.iter().map(|p| number_of(p.get("providerRef"))).collect::<CResult<_>>()?;
            let r = self.post_json(GENERATE_PICKUP, &json!({ "shipment_id": ids })).await?;
            if js_number(oprop(Some(&r), "pickup_status"))? != 1.0 {
                let empty = json!("");
                let said_v = or(or(oprop(Some(&r), "message"), oprop(oprop(Some(&r), "response"), "data")), Some(&empty));
                let said = js_trim(&text_of(said_v.unwrap_or(&empty), "pickup message")?).to_string();
                let message = if said.is_empty() { "Shiprocket did not take the pickup.".to_string() } else { format!("Shiprocket did not take the pickup: {said}") };
                return Err(CourierErr::Courier {
                    kind: Kind::Rejected,
                    provider: ID.to_string(),
                    message,
                    status: None,
                    detail: None,
                    reason: (!said.is_empty()).then_some(said),
                });
            }
            let token = match oprop(prop(Some(&r), "response")?, "pickup_token_number") {
                None | Some(Value::Null) => String::new(),
                Some(v @ (Value::String(_) | Value::Number(_) | Value::Bool(_))) => js_trim(&js_string(Some(v))?).to_string(),
                Some(_) => return Err(port("pickup_token_number is an object or list")),
            };
            let id = if token.is_empty() {
                let awbs: Vec<String> = parcels.iter().map(|p| if nullish(p.get("waybill")) { Ok(String::new()) } else { js_string(p.get("waybill")) }).collect::<CResult<_>>()?;
                awbs.join(", ")
            } else {
                token
            };
            Ok(json!({ "providerPickupId": id }))
        })
    }

    fn ndr_action<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            self.ready()?;
            if input.get("action") == Some(&json!("rto")) {
                return Err(CourierErr::courier(
                    Kind::Unavailable,
                    ID,
                    "Shiprocket has no confirmed API to force an RTO from here; use the Shiprocket dashboard.",
                ));
            }
            let mut body = Map::new();
            put(&mut body, "awb", input.get("waybill"));
            for (from, to) in [("address", "address1"), ("phone", "phone"), ("deferredDate", "deferred_date"), ("comment", "comments")] {
                if truthy(input.get(from)) {
                    put(&mut body, to, input.get(from));
                }
            }
            let result = self.post_json("/ndr/reattempt", &Value::Object(body)).await?;
            let err = prop(Some(&result), "error")?;
            if truthy(err) {
                return Err(rejected(js_string(err)?));
            }
            Ok(json!({ "accepted": true }))
        })
    }

    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move {
            self.ready()?;
            let message = match self.token().await {
                Ok(_) => return Ok(json!({ "ok": true, "message": format!("Connected to Shiprocket at {}.", self.base) })),
                Err(CourierErr::Courier { kind: Kind::Auth, .. }) => "Shiprocket rejected the email/password. Check these are the API user's credentials \
                     (Settings > API in Shiprocket) - a separate login from the merchant dashboard account."
                    .to_string(),
                Err(CourierErr::Courier { message, .. }) => message,
                Err(CourierErr::Plain(m)) => m,
                Err(CourierErr::Port(why)) => return Err(CourierErr::Port(why)),
            };
            Ok(json!({ "ok": false, "message": message }))
        })
    }
}

#[cfg(test)]
mod track_tests {
    use super::*;

    fn message(r: CResult<Value>) -> String {
        match r {
            Err(CourierErr::Courier { kind: Kind::BadResponse, message, .. }) => message,
            other => panic!("expected a bad_response error, got {other:?}"),
        }
    }

    fn statuses(t: &Value) -> Vec<&str> {
        t["events"].as_array().unwrap().iter().map(|e| e["status"].as_str().unwrap()).collect()
    }

    #[test]
    fn reads_the_documented_top_level_shape() {
        let t = tracking_from(
            "SR999",
            &json!({ "tracking_data": {
                "track_status": 1, "shipment_status": 18,
                "shipment_track": [{ "awb_code": "SR999", "courier_company_id": 51, "current_status": "In Transit" }],
                "track_url": "https://track/SR999", "etd": "2026-09-28 12:00:00",
                "shipment_track_activities": [
                    { "date": "2026-09-22 08:00:00", "status": "In Transit", "activity": "In Transit", "location": "Delhi Hub" },
                    { "date": "2026-09-21 18:00:00", "status": "Picked Up", "activity": "Picked Up", "location": "Sonipat" }
                ]
            }}),
        )
        .unwrap();
        assert_eq!(t["status"], "in_transit");
        assert_eq!(t["expectedDate"], "2026-09-28");
        assert_eq!(t["trackingUrl"], "https://track/SR999");
        assert_eq!(statuses(&t), ["picked_up", "in_transit"]);
        assert_eq!(t["events"][1]["at"], "2026-09-22T02:30:00.000Z");
    }

    #[test]
    fn status_from_shipment_track_and_scan_words_from_the_label() {
        let t = tracking_from(
            "141123221084922",
            &json!({ "tracking_data": {
                "track_status": 1, "shipment_status": 7,
                "shipment_track": [{ "awb_code": "141123221084922", "current_status": "Delivered" }],
                "shipment_track_activities": [
                    { "date": "2026-12-31 11:37:00", "status": "000-T-DL", "activity": "SHIPMENT DELIVERED", "location": "DELHI", "sr-status": 7, "sr-status-label": "DELIVERED" },
                    { "date": "2026-12-30 20:28:00", "status": "015-S-PU", "activity": "PICKUP DONE", "location": "SONIPAT", "sr-status": 42, "sr-status-label": "PICKED UP" },
                    { "date": "2026-12-30 19:00:00", "status": "X", "activity": "Manifested", "sr-status-label": "NA" }
                ]
            }}),
        )
        .unwrap();
        assert_eq!(t["status"], "delivered");
        assert_eq!(statuses(&t), ["in_transit", "picked_up", "delivered"]);
        assert_eq!(t["events"][2]["description"], "SHIPMENT DELIVERED");
    }

    #[test]
    fn still_reads_the_awb_keyed_shape() {
        let keyed = tracking_from("SR999", &json!({ "SR999": { "tracking_data": { "current_status": "Out For Delivery", "shipment_track_activities": [] } } })).unwrap();
        assert_eq!(keyed["status"], "out_for_delivery");
        let other = tracking_from("SR999", &json!({ "SR111": { "tracking_data": { "current_status": "Delivered", "shipment_track_activities": [] } } })).unwrap();
        assert_eq!(other["status"], "delivered");
    }

    #[test]
    fn passes_on_shiprockets_words_when_there_are_no_scans() {
        let aahh = "Aahh! There is no activities found in our DB. Please have some patience it will be updated soon.";
        assert_eq!(message(tracking_from("SR1", &json!({ "tracking_data": { "track_status": 0, "error": aahh } }))), aahh);
        assert_eq!(message(tracking_from("SR1", &json!({ "tracking_data": { "track_status": 0, "error": "Ohh! AWB has been cancelled." } }))), "Ohh! AWB has been cancelled.");
        assert_eq!(message(tracking_from("SR1", &json!({ "tracking_data": { "track_status": 0 } }))), "Shiprocket has no tracking scans for this AWB yet.");
        let long = message(tracking_from("SR1", &json!({ "tracking_data": { "track_status": 0, "error": "x".repeat(500) } })));
        assert_eq!(long.encode_utf16().count(), 200);
        assert!(long.ends_with('\u{2026}'));
    }

    #[test]
    fn reads_returns_and_failed_attempts_before_delivered() {
        let m = |t: &str| map_status(Some(&json!(t))).unwrap();
        for t in ["RTO Delivered", "RTO DELIVERED", "RTO INITIATED", "RTO In Transit", "rto_ofd", "Returned"] {
            assert_eq!(m(t), "rto", "{t}");
        }
        for t in ["UNDELIVERED", "Undelivered", "Not Delivered", "Reached Sorto Hub"] {
            assert_eq!(m(t), "in_transit", "{t}");
        }
        assert_eq!(m("Delivered"), "delivered");
        assert_eq!(m("DELIVERED"), "delivered");
        let t = tracking_from(
            "SR1",
            &json!({ "tracking_data": {
                "track_status": 1,
                "shipment_track": [{ "current_status": "RTO Delivered" }],
                "shipment_track_activities": [
                    { "date": "2027-01-01 10:00:00", "status": "000-T-DL", "activity": "RTO DELIVERED", "sr-status-label": "RTO DELIVERED" },
                    { "date": "2026-12-31 10:00:00", "status": "UD", "activity": "Consignee unavailable", "sr-status-label": "UNDELIVERED" }
                ]
            }}),
        )
        .unwrap();
        assert_eq!(t["status"], "rto");
        assert_eq!(statuses(&t), ["in_transit", "rto"]);
    }

    #[test]
    fn no_record_only_without_tracking_data() {
        assert_eq!(message(tracking_from("SR1", &json!({}))), "Shiprocket has no record of this AWB.");
        assert_eq!(message(tracking_from("SR1", &json!({ "tracking_data": null }))), "Shiprocket has no record of this AWB.");
    }

    #[test]
    fn keeps_tracking_when_a_scan_date_cannot_be_read() {
        let t = tracking_from(
            "SR999",
            &json!({ "tracking_data": { "track_status": 1, "shipment_track": [{ "current_status": "In Transit" }], "shipment_track_activities": [{ "date": "not a date", "status": "In Transit" }] } }),
        )
        .unwrap();
        assert_eq!(t["status"], "in_transit");
        assert_eq!(t["events"].as_array().unwrap().len(), 1);
        assert_eq!(t["events"][0]["at"], "1970-01-01T00:00:00.000Z");
    }
}
