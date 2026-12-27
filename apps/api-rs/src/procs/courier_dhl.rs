//! DHL Express (packages/shipping-dhl-express, MyDHL API): `validateConfig`, rates
//! (`checkServiceability`, `quoteOptions`, `quoteRate`), booking with label and commercial
//! invoice (`createShipment`), `track`, `cancel` (the pickup booked with the shipment) and
//! `verifyCredentials`. Auth is HTTP Basic (API key : secret).
//!
//! DHL's own `call` (not `courierFetch`) is mirrored: 401/403 auth, 429 rate limited, a 4xx is
//! rejected with DHL's `detail` + `additionalDetails`, a 5xx unavailable, an empty 2xx body is `{}`.
//!
//! Also holds the helpers both export couriers share (FedEx imports them): `customsLines`,
//! `customsTotalPaise`, `missingHsCodeMessage`, `indiaLocalTime`, `wrapAddressLines`,
//! `isDomesticCountry`, the ES date-string parse, `toISOString`, `JSON.parse`, the raw send.
//!
//! Hands back (`Port`) where JS could read differently: a value TS would throw a TypeError on
//! (a `null` answer, a number where it calls `.trim()`), a date string outside the plain ISO
//! form (JS's legacy parser), a redirect (fetch follows it, api-rs does not), a JSON body
//! serde reads differently (lone surrogates, huge numbers, deep nesting).

use super::courier_core::{
    enc, form_query, js_coalesce, js_json, js_max, js_num_str, js_num_value, js_number, js_oprop, js_prop, js_put, js_round, js_slice16, js_trim, js_ws,
    mark_sent, request, truthy, valid_pincode, CResult, Courier, CourierErr, Factory, Fut, Kind,
};
use base64::Engine;
use chrono::{NaiveDate, TimeZone, Utc};
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

const ID: &str = "dhl-express";
const NAME: &str = "DHL Express";
/// `DHL_EXPRESS_TEST_URL` / `DHL_EXPRESS_LIVE_URL`.
const TEST_URL: &str = "https://express.api.dhl.com/mydhlapi/test";
const LIVE_URL: &str = "https://express.api.dhl.com/mydhlapi";
/// `DHL_EXPRESS_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "tracking", "cancel", "international"];
const QUICK_TIMEOUT_MS: u64 = 10_000;
const BOOKING_TIMEOUT_MS: u64 = 30_000;
const DEFAULT_PRODUCT: &str = "P";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: NAME,
        fields: &[
            ("apiKey", false),
            ("apiSecret", true),
            ("accountNumber", false),
            ("originPincode", false),
            ("originCity", false),
            ("iec", false),
            ("mode", false),
            ("bookPickup", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct Dhl {
    api_key: String,
    api_secret: String,
    account_number: String,
    origin_pincode: String,
    origin_city: String,
    iec: Option<String>,
    live: bool,
    book_pickup: bool,
}

// ---- Shared helpers (FedEx uses them too) -----------------------------------------------------

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(why.into())
}

/// Prefixes an untagged hand-back with the courier id.
pub(super) fn tag(id: &str, e: CourierErr) -> CourierErr {
    match e {
        CourierErr::Port(w) if !w.starts_with(&format!("{id}:")) => CourierErr::Port(format!("{id}: {w}")),
        other => other,
    }
}

pub(super) fn cerr(kind: Kind, provider: &str, message: impl Into<String>, status: Option<u16>) -> CourierErr {
    CourierErr::Courier { kind, provider: provider.to_string(), message: message.into(), status, detail: None, reason: None }
}

/// A value TS calls string methods on: a string, else a TypeError in TS.
pub(super) fn str_of<'a>(v: Option<&'a Value>, what: &str) -> CResult<&'a str> {
    match v {
        Some(Value::String(s)) => Ok(s),
        _ => Err(port(format!("{what} is not a string"))),
    }
}

/// `x?.trim()` and friends: nullish is None, a string Some, anything else a TypeError in TS.
pub(super) fn opt_str<'a>(v: Option<&'a Value>, what: &str) -> CResult<Option<&'a str>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(port(format!("{what} is not a string"))),
    }
}

/// A number TS does arithmetic on; anything but a JSON number hands back.
pub(super) fn num_of(v: Option<&Value>, what: &str) -> CResult<f64> {
    match v {
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        _ => Err(port(format!("{what} is not a number"))),
    }
}

/// `(x ?? 0)` where TS then does arithmetic: nullish 0, a number itself, else hands back.
pub(super) fn num_or0(v: Option<&Value>, what: &str) -> CResult<f64> {
    match v {
        None | Some(Value::Null) => Ok(0.0),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        _ => Err(port(format!("{what} is not a number"))),
    }
}

/// `typeof v === 'number'`: the number.
pub(super) fn as_num(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64(),
        _ => None,
    }
}

/// `x ?? []` (or `x?.`) before an array method: nullish is empty, a list itself, else a
/// TypeError in TS.
pub(super) fn arr_opt<'a>(v: Option<&'a Value>, what: &str) -> CResult<&'a [Value]> {
    match v {
        None | Some(Value::Null) => Ok(&[]),
        Some(Value::Array(a)) => Ok(a),
        Some(_) => Err(port(format!("{what} is not a list"))),
    }
}

/// `list.find(pred)`: elements are read in order until one matches.
pub(super) fn find_el<'a>(list: &'a [Value], mut pred: impl FnMut(&'a Value) -> CResult<bool>) -> CResult<Option<&'a Value>> {
    for x in list {
        if pred(x)? {
            return Ok(Some(x));
        }
    }
    Ok(None)
}

/// `v.k` on a list element (a `null` element is a TypeError in TS).
pub(super) fn el<'a>(v: &'a Value, k: &str) -> CResult<Option<&'a Value>> {
    js_prop(Some(v), k)
}

/// `v === 'text'`.
pub(super) fn is_str(v: Option<&Value>, s: &str) -> bool {
    matches!(v, Some(Value::String(x)) if x == s)
}

/// `a === b` between two JSON values (two objects are never the same reference).
pub(super) fn strict_eq(a: Option<&Value>, b: &Value) -> bool {
    match (a, b) {
        (Some(Value::String(x)), Value::String(y)) => x == y,
        (Some(Value::Number(x)), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Some(Value::Bool(x)), Value::Bool(y)) => x == y,
        (Some(Value::Null), Value::Null) => true,
        _ => false,
    }
}

pub(super) fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `isDomesticCountry`: India, or no country given.
pub(super) fn is_domestic(v: Option<&Value>) -> CResult<bool> {
    let Some(c) = opt_str(v, "country")? else { return Ok(true) };
    let c = js_trim(c).to_uppercase();
    Ok(c.is_empty() || c == "IN" || c == "IND" || c == "INDIA")
}

/// `Date.now()`.
pub(super) fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

fn utc_of(ms: i64) -> CResult<chrono::DateTime<Utc>> {
    match Utc.timestamp_millis_opt(ms) {
        chrono::LocalResult::Single(d) if (0..=9999).contains(&chrono::Datelike::year(&d)) => Ok(d),
        _ => Err(port("a date outside the years 0 to 9999")),
    }
}

/// `new Date(ms).toISOString()`.
pub(super) fn iso_ms(ms: i64) -> CResult<String> {
    Ok(utc_of(ms)?.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

/// `indiaLocalTime(now, minutesAhead)`: "YYYY-MM-DDTHH:mm:ss" in India.
pub(super) fn india_local_time(now: i64, minutes_ahead: i64) -> CResult<String> {
    Ok(utc_of(now + (330 + minutes_ahead) * 60_000)?.format("%Y-%m-%dT%H:%M:%S").to_string())
}

/// `new Date(s).getTime()` for the ES date-time forms JS reads the same everywhere: a bare date
/// (UTC) or a date-time with `Z` or an offset. Anything else (no zone = the server's local
/// time, JS's legacy forms, out-of-range parts) hands back.
pub(super) fn parse_js_date(s: &str) -> CResult<i64> {
    static DAY: OnceLock<regex::Regex> = OnceLock::new();
    static FULL: OnceLock<regex::Regex> = OnceLock::new();
    let day = DAY.get_or_init(|| regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})$").expect("day"));
    let full = FULL.get_or_init(|| {
        regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{3}))?)?(Z|([+-])([0-9]{2}):([0-9]{2}))$").expect("full")
    });
    let n = |x: &str| x.parse::<u32>().unwrap_or(99);
    let bad = || port(format!("a date JS may read differently: {s}"));
    if let Some(c) = day.captures(s) {
        let d = NaiveDate::from_ymd_opt(n(&c[1]) as i32, n(&c[2]), n(&c[3])).ok_or_else(bad)?;
        let dt = d.and_hms_opt(0, 0, 0).ok_or_else(bad)?;
        return Ok(Utc.from_utc_datetime(&dt).timestamp_millis());
    }
    let Some(c) = full.captures(s) else { return Err(bad()) };
    let d = NaiveDate::from_ymd_opt(n(&c[1]) as i32, n(&c[2]), n(&c[3])).ok_or_else(bad)?;
    let (h, mi) = (n(&c[4]), n(&c[5]));
    let sec = c.get(6).map_or(0, |m| n(m.as_str()));
    let milli = c.get(7).map_or(0, |m| n(m.as_str()));
    if h > 23 || mi > 59 || sec > 59 {
        return Err(bad());
    }
    let dt = d.and_hms_milli_opt(h, mi, sec, milli).ok_or_else(bad)?;
    let mut ms = Utc.from_utc_datetime(&dt).timestamp_millis();
    if &c[8] != "Z" {
        let (oh, om) = (n(&c[10]), n(&c[11]));
        if oh > 23 || om > 59 {
            return Err(bad());
        }
        let off = i64::from(oh * 60 + om) * 60_000;
        ms = if &c[9] == "+" { ms - off } else { ms + off };
    }
    Ok(ms)
}

/// `wrapAddressLines(parts, max, count)`.
pub(super) fn wrap_address_lines(parts: &[Option<&Value>], max: usize, count: usize) -> CResult<Vec<String>> {
    let mut kept: Vec<&str> = Vec::new();
    for p in parts {
        match p {
            None | Some(Value::Null) => {}
            Some(Value::String(s)) => {
                if !js_trim(s).is_empty() {
                    kept.push(s);
                }
            }
            Some(_) => return Err(port("an address line is not a string")),
        }
    }
    let text = kept.join(", ");
    let mut lines: Vec<String> = Vec::new();
    let mut current = String::new();
    for word in text.split(js_ws).filter(|w| !w.is_empty()) {
        let next = if current.is_empty() { word.to_string() } else { format!("{current} {word}") };
        if len16(&next) > max {
            if !current.is_empty() {
                lines.push(std::mem::take(&mut current));
            }
            current = js_slice16(word, max)?;
        } else {
            current = next;
        }
    }
    if !current.is_empty() {
        lines.push(current);
    }
    lines.truncate(count);
    Ok(lines)
}

/// `CustomsLine` (sku is not read by either courier).
pub(super) struct CustomsLine {
    pub title: Option<Value>,
    pub quantity: f64,
    pub unit_price_paise: f64,
    pub hs_code: String,
    pub country_of_origin: String,
    pub unit_weight_grams: f64,
}

impl CustomsLine {
    pub fn title_str(&self) -> CResult<&str> {
        str_of(self.title.as_ref(), "line title")
    }
}

/// `normaliseHsCode`.
fn normalise_hs(raw: Option<&Value>) -> CResult<Option<String>> {
    let s = opt_str(raw, "hsCode")?.unwrap_or("");
    let digits: String = s.chars().filter(|c| !js_ws(*c) && *c != '.').collect();
    let ok = (6..=10).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit());
    Ok(ok.then_some(digits))
}

/// A value as `Array.prototype.join` writes it.
pub(super) fn join_text(v: Option<&Value>) -> CResult<String> {
    match v {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(s)) => Ok(s.clone()),
        Some(Value::Number(n)) => js_num_str(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::Bool(b)) => Ok(b.to_string()),
        Some(_) => Err(port("joining an object or list")),
    }
}

/// `customsLines(input)`: `Err(titles)` is `{ ok: false, missingHsCode }`.
pub(super) fn customs_lines(input: &Value) -> CResult<Result<Vec<CustomsLine>, Vec<String>>> {
    let lines = match js_prop(Some(input), "lines")? {
        Some(Value::Array(a)) => a,
        _ => return Err(port("input.lines is not a list")),
    };
    let mut missing = Vec::new();
    for l in lines {
        if normalise_hs(el(l, "hsCode")?)?.is_none() {
            missing.push(join_text(el(l, "title")?)?);
        }
    }
    if !missing.is_empty() {
        return Ok(Err(missing));
    }
    let mut known = 0.0;
    for l in lines {
        known += num_or0(el(l, "unitWeightGrams")?, "unitWeightGrams")? * num_of(el(l, "quantity")?, "quantity")?;
    }
    let mut unknown_units = 0.0;
    for l in lines {
        if !truthy(el(l, "unitWeightGrams")?) {
            unknown_units += num_of(el(l, "quantity")?, "quantity")?;
        }
    }
    let share = if unknown_units != 0.0 && !unknown_units.is_nan() {
        let w = num_of(js_prop(Some(input), "weightGrams")?, "weightGrams")?;
        js_max(((w - known) / unknown_units).floor(), 1.0)
    } else {
        0.0
    };
    let mut out = Vec::new();
    for l in lines {
        let quantity = num_of(el(l, "quantity")?, "quantity")?;
        let unit_price = num_of(el(l, "unitPricePaise")?, "unitPricePaise")?;
        let units: Vec<(f64, f64)> = match el(l, "customsPaise")? {
            None => vec![(quantity, unit_price)],
            Some(_) if quantity <= 0.0 => vec![(quantity, unit_price)],
            Some(cp) => {
                let cp = num_or0(Some(cp), "customsPaise")?;
                let u = (cp / quantity).floor();
                let over = cp - u * quantity;
                if over == 0.0 {
                    vec![(quantity, u)]
                } else {
                    vec![(quantity - over, u), (over, u + 1.0)]
                }
            }
        };
        let hs = normalise_hs(el(l, "hsCode")?)?.unwrap_or_default();
        let coo_raw = opt_str(el(l, "countryOfOrigin")?, "countryOfOrigin")?.unwrap_or("");
        let coo = js_slice16(&js_trim(coo_raw).to_uppercase(), 2)?;
        let coo = if coo.is_empty() { "IN".to_string() } else { coo };
        let uw = el(l, "unitWeightGrams")?;
        let unit_weight = if truthy(uw) { num_of(uw, "unitWeightGrams")? } else { share };
        for (q, p) in units {
            out.push(CustomsLine {
                title: el(l, "title")?.cloned(),
                quantity: q,
                unit_price_paise: p,
                hs_code: hs.clone(),
                country_of_origin: coo.clone(),
                unit_weight_grams: unit_weight,
            });
        }
    }
    Ok(Ok(out))
}

/// `customsTotalPaise`.
pub(super) fn customs_total_paise(lines: &[CustomsLine]) -> f64 {
    lines.iter().fold(0.0, |sum, l| sum + l.unit_price_paise * l.quantity)
}

/// `missingHsCodeMessage`.
pub(super) fn missing_hs_code_message(courier: &str, titles: &[String]) -> String {
    let mut list = titles.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
    if titles.len() > 3 {
        list.push_str(&format!(" and {} more", titles.len() - 3));
    }
    format!("{courier} needs an HS code on every item for customs. Add one to {list} (product › Shipping › HS code), then book again.")
}

/// `rupees`: `Math.round(paise) / 100`.
pub(super) fn rupees(paise: f64) -> f64 {
    js_round(paise) / 100.0
}

/// Sends one request (a timeout or transport failure as the adapter's own `CourierError`).
pub(super) async fn send_raw(provider: &str, name: &str, req: reqwest::RequestBuilder, timeout_ms: u64) -> CResult<reqwest::Response> {
    mark_sent();
    match req.timeout(std::time::Duration::from_millis(timeout_ms)).send().await {
        Ok(r) => {
            let s = r.status().as_u16();
            if (300..400).contains(&s) {
                return Err(port(format!("HTTP {s} redirect (fetch follows it)")));
            }
            Ok(r)
        }
        Err(e) if e.is_timeout() => Err(cerr(Kind::Timeout, provider, format!("{name} did not answer within {timeout_ms}ms."), None)),
        Err(_) => Err(cerr(Kind::Unavailable, provider, format!("Could not reach {name}."), None)),
    }
}

/// `res.text()`: UTF-8 with bad bytes replaced and a leading BOM dropped.
pub(super) async fn read_text(res: reqwest::Response) -> CResult<String> {
    let bytes = res.bytes().await.map_err(|_| port("the answer body could not be read"))?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_string())
}

/// `JSON.parse(text)`: `None` where JS throws; a body serde may read differently hands back.
pub(super) fn parse_json(text: &str) -> CResult<Option<Value>> {
    match serde_json::from_str::<Value>(text) {
        Ok(v) => Ok(Some(v)),
        Err(e) => {
            static SURR: OnceLock<regex::Regex> = OnceLock::new();
            let surr = SURR.get_or_init(|| regex::Regex::new(r"\\u[dD][89a-fA-F]").expect("surrogate"));
            let m = e.to_string();
            if surr.is_match(text) || m.contains("recursion limit") || m.contains("out of range") {
                return Err(port("a JSON body JS may parse differently"));
            }
            Ok(None)
        }
    }
}

// ---- Config -----------------------------------------------------------------------------------

fn alnum10(s: &str) -> bool {
    s.len() == 10 && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| s(k).map(|v| js_trim(v).to_string());
    let mut errors = Vec::new();
    if t("apiKey").unwrap_or_default().is_empty() {
        errors.push("API key is required".to_string());
    }
    if t("apiSecret").unwrap_or_default().is_empty() {
        errors.push("API secret is required".to_string());
    }
    let acct = t("accountNumber").unwrap_or_default();
    if !((6..=12).contains(&acct.len()) && acct.bytes().all(|b| b.is_ascii_digit())) {
        errors.push("DHL account number must be digits".to_string());
    }
    if !valid_pincode(t("originPincode").as_deref()) {
        errors.push("origin PIN code must be 6 digits".to_string());
    }
    if t("originCity").unwrap_or_default().is_empty() {
        errors.push("origin city is required".to_string());
    }
    let iec = t("iec").filter(|v| !v.is_empty());
    if let Some(i) = &iec {
        if !alnum10(i) {
            errors.push("IEC must be 10 letters or digits".to_string());
        }
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(Box::new(Dhl {
        api_key: t("apiKey").unwrap_or_default(),
        api_secret: s("apiSecret").unwrap_or_default().to_string(),
        account_number: acct,
        origin_pincode: t("originPincode").unwrap_or_default(),
        origin_city: t("originCity").unwrap_or_default(),
        iec: iec.map(|i| i.to_uppercase()),
        live: s("mode") == Some("live"),
        book_pickup: s("bookPickup") != Some("false"),
    }))
}

// ---- Pure mapping -----------------------------------------------------------------------------

/// `mapDhlEvent`.
fn map_event(code: Option<&Value>) -> CResult<&'static str> {
    let c = opt_str(code, "typeCode")?.unwrap_or("").to_uppercase();
    Ok(match c.as_str() {
        "OK" => "delivered",
        "WC" => "out_for_delivery",
        "PU" => "picked_up",
        "RT" | "RD" => "rto",
        "CA" => "cancelled",
        "SA" | "PL" => "created",
        _ => "in_transit",
    })
}

fn kg(grams: f64) -> f64 {
    js_max(js_round(grams) / 1000.0, 0.001)
}

fn charge_kind(code: Option<&Value>) -> &'static str {
    if !truthy(code) {
        "freight"
    } else if is_str(code, "FF") {
        "fuel"
    } else if is_str(code, "II") {
        "insurance"
    } else {
        "other"
    }
}

fn word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// `titleCase`: lower-case, `\b\w` upper-cased, the first `\bNondoc\b` (any case) dropped, trimmed.
fn title_case(name: &str) -> String {
    let lower = name.to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut prev_word = false;
    for ch in lower.chars() {
        let w = ch.is_ascii() && word_byte(ch as u8);
        if w && !prev_word {
            out.push(ch.to_ascii_uppercase());
        } else {
            out.push(ch);
        }
        prev_word = w;
    }
    let b = out.as_bytes();
    let mut cut = None;
    let mut i = 0;
    while i + 6 <= b.len() {
        let before = i == 0 || !word_byte(b[i - 1]);
        let after = i + 6 == b.len() || !word_byte(b[i + 6]);
        if before && after && b[i..i + 6].eq_ignore_ascii_case(b"nondoc") {
            cut = Some(i);
            break;
        }
        i += 1;
    }
    let s = match cut {
        Some(i) => format!("{}{}", &out[..i], &out[i + 6..]),
        None => out,
    };
    js_trim(&s).to_string()
}

/// `inrTotal`: the billing-currency INR price, else any INR one; `(paise, currencyType)`.
fn inr_total(prices: &[Value]) -> CResult<Option<(f64, Value)>> {
    let mut found = find_el(prices, |p| Ok(is_str(el(p, "currencyType")?, "BILLC") && is_str(el(p, "priceCurrency")?, "INR")))?;
    if found.is_none() {
        found = find_el(prices, |p| Ok(is_str(el(p, "priceCurrency")?, "INR")))?;
    }
    let Some(p) = found else { return Ok(None) };
    let Some(price) = as_num(el(p, "price")?) else { return Ok(None) };
    if price <= 0.0 {
        return Ok(None);
    }
    let ctype = js_coalesce(el(p, "currencyType")?, None).cloned().unwrap_or_else(|| json!("BILLC"));
    Ok(Some((js_round(price * 100.0), ctype)))
}

/// `Number(p.deliveryCapabilities?.totalTransitDays)`.
fn transit_of(p: &Value) -> CResult<f64> {
    js_number(js_oprop(el(p, "deliveryCapabilities")?, "totalTransitDays"))
}

fn days_value(d: Option<f64>) -> CResult<Value> {
    match d {
        Some(n) => js_num_value(n),
        None => Ok(Value::Null),
    }
}

/// `toOption(product)`.
fn to_option(product: &Value) -> CResult<Option<Value>> {
    let total = inr_total(arr_opt(el(product, "totalPrice")?, "totalPrice")?)?;
    let code = el(product, "productCode")?;
    let Some((paise, ctype)) = total else { return Ok(None) };
    if !truthy(code) {
        return Ok(None);
    }
    let days = transit_of(product)?;
    let transit = (days.is_finite() && days > 0.0).then_some(days);
    let detail = find_el(arr_opt(el(product, "detailedPriceBreakdown")?, "detailedPriceBreakdown")?, |d| Ok(strict_eq(el(d, "currencyType")?, &ctype)))?;
    let breakdown = match detail {
        Some(d) => arr_opt(el(d, "breakdown")?, "breakdown")?,
        None => &[],
    };
    let mut charges = Vec::new();
    for b in breakdown {
        if let Some(price) = as_num(el(b, "price")?) {
            if price > 0.0 {
                charges.push(json!({ "kind": charge_kind(el(b, "serviceCode")?), "pricePaise": js_num_value(js_round(price * 100.0))? }));
            }
        }
    }
    let tpb = find_el(arr_opt(el(product, "totalPriceBreakdown")?, "totalPriceBreakdown")?, |d| Ok(strict_eq(el(d, "currencyType")?, &ctype)))?;
    let tax = match tpb {
        Some(d) => find_el(arr_opt(el(d, "priceBreakdown")?, "priceBreakdown")?, |b| Ok(is_str(el(b, "typeCode")?, "STTXA")))?.map(|b| el(b, "price")).transpose()?.flatten(),
        None => None,
    };
    if let Some(t) = as_num(tax) {
        if t > 0.0 {
            charges.push(json!({ "kind": "gst", "pricePaise": js_num_value(js_round(t * 100.0))? }));
        }
    }
    let zero = json!(0);
    let weight = el(product, "weight")?;
    let vol = js_number(js_coalesce(js_oprop(weight, "volumetric"), Some(&zero)))?;
    let provided = js_number(js_coalesce(js_oprop(weight, "provided"), Some(&zero)))?;
    let chargeable = js_max(vol, provided);
    let name = str_of(js_coalesce(el(product, "productName")?, code), "productName")?;
    Ok(Some(json!({
        "serviceId": code.cloned().unwrap_or(Value::Null),
        "serviceLabel": title_case(name),
        "carrier": null,
        "pricePaise": js_num_value(paise)?,
        "minTransitDays": days_value(transit)?,
        "maxTransitDays": days_value(transit)?,
        "codAvailable": false,
        "charges": charges,
        "chargeableWeightGrams": if chargeable > 0.0 { js_num_value(js_round(chargeable * 1000.0))? } else { Value::Null },
    })))
}

fn closed(reason: &str) -> Value {
    json!({
        "provider": ID,
        "serviceable": false,
        "codAvailable": false,
        "prepaidAvailable": false,
        "minTransitDays": null,
        "maxTransitDays": null,
        "reason": reason,
    })
}

/// `addressLines` spread into `postalAddress`.
fn postal_address(a: &Value, force_in: bool) -> CResult<Value> {
    let country = if force_in || is_domestic(el(a, "country")?)? { "IN".to_string() } else { js_trim(str_of(el(a, "country")?, "country")?).to_uppercase() };
    let province = opt_str(el(a, "state")?, "state")?.map(js_trim);
    let mut m = Map::new();
    m.insert("postalCode".into(), json!(js_slice16(js_trim(str_of(el(a, "pincode")?, "pincode")?), 12)?));
    m.insert("cityName".into(), json!(js_slice16(js_trim(str_of(el(a, "city")?, "city")?), 45)?));
    m.insert("countryCode".into(), json!(country));
    if let Some(p) = province {
        if !p.is_empty() && len16(p) >= 2 {
            m.insert("provinceCode".into(), json!(js_slice16(p, 35)?));
        }
    }
    let lines = wrap_address_lines(&[el(a, "line1")?, el(a, "line2")?], 45, 3)?;
    match lines.first() {
        Some(l) => {
            m.insert("addressLine1".into(), json!(l));
        }
        None => js_put(&mut m, "addressLine1", el(a, "city")?),
    }
    for (i, k) in [(1, "addressLine2"), (2, "addressLine3")] {
        if let Some(l) = lines.get(i).filter(|l| !l.is_empty()) {
            m.insert(k.into(), json!(l));
        }
    }
    Ok(Value::Object(m))
}

// ---- Provider ---------------------------------------------------------------------------------

struct RateAsk<'a> {
    pin: Option<&'a Value>,
    country: &'a str,
    city: Option<&'a Value>,
    weight_grams: f64,
    declared_paise: f64,
    dims: Option<&'a Value>,
}

impl Dhl {
    fn base(&self) -> &'static str {
        if self.live {
            LIVE_URL
        } else {
            TEST_URL
        }
    }

    /// `call`: one MyDHL API request; the parsed body (`{}` for an empty one).
    async fn call(&self, method: Method, path: &str, query: Option<&[(&str, String)]>, body: Option<&Value>, timeout_ms: u64) -> CResult<Value> {
        let qs = query.map(|q| format!("?{}", form_query(q))).unwrap_or_default();
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", self.api_key, self.api_secret));
        let text_body = body.map(js_json).transpose()?;
        let mut req = request(method, &format!("{}{}{}", self.base(), path, qs)).header("Authorization", format!("Basic {auth}")).header("Accept", "application/json");
        if let Some(t) = text_body {
            req = req.header("Content-Type", "application/json").body(t);
        }
        let res = send_raw(ID, NAME, req, timeout_ms).await?;
        let status = res.status().as_u16();
        if status == 401 || status == 403 {
            return Err(cerr(Kind::Auth, ID, "DHL Express rejected the API key or secret.", Some(status)));
        }
        if status == 429 {
            return Err(cerr(Kind::RateLimited, ID, "DHL Express is rate limiting us.", Some(status)));
        }
        let text = read_text(res).await?;
        if !(200..300).contains(&status) {
            let problem = parse_json(&text)?.unwrap_or_else(|| json!({}));
            let mut parts: Vec<String> = Vec::new();
            let detail = js_prop(Some(&problem), "detail")?;
            let mut items: Vec<Value> = vec![detail.cloned().unwrap_or(Value::Null)];
            match js_prop(Some(&problem), "additionalDetails")? {
                None | Some(Value::Null) => {}
                Some(Value::Array(a)) => items.extend(a.iter().cloned()),
                Some(Value::String(s)) => items.extend(s.chars().map(|c| json!(c.to_string()))),
                Some(_) => return Err(port("additionalDetails is not a list")),
            }
            for x in &items {
                if truthy(Some(x)) {
                    parts.push(join_text(Some(x))?);
                }
            }
            let detail = parts.join(" ");
            let kind = if status >= 500 { Kind::Unavailable } else { Kind::Rejected };
            let msg = if detail.is_empty() { format!("DHL Express returned HTTP {status}.") } else { format!("DHL Express: {detail}") };
            return Err(cerr(kind, ID, msg, Some(status)));
        }
        if text.is_empty() {
            return Ok(json!({}));
        }
        parse_json(&text)?.ok_or_else(|| cerr(Kind::BadResponse, ID, "DHL Express returned a non-JSON body.", None))
    }

    fn ship_time(&self, now: i64, minutes_ahead: i64) -> CResult<String> {
        Ok(format!("{} GMT+05:30", india_local_time(now, minutes_ahead)?))
    }

    async fn rates(&self, q: RateAsk<'_>) -> CResult<Vec<Value>> {
        let city = opt_str(q.city, "destinationCity")?;
        let Some(city) = city.filter(|c| !js_trim(c).is_empty()) else {
            return Err(cerr(Kind::Rejected, ID, "DHL Express needs the destination city to quote. Add it to the shipping address.", None));
        };
        let pin = str_of(q.pin, "destinationPincode")?;
        let default_box = json!({ "length": 10, "width": 10, "height": 10 });
        let body = json!({
            "customerDetails": {
                "shipperDetails": { "postalCode": self.origin_pincode, "cityName": self.origin_city, "countryCode": "IN" },
                "receiverDetails": {
                    "postalCode": js_slice16(js_trim(pin), 12)?,
                    "cityName": js_slice16(js_trim(city), 45)?,
                    "countryCode": js_trim(q.country).to_uppercase(),
                },
            },
            "accounts": [{ "typeCode": "shipper", "number": self.account_number }],
            "plannedShippingDateAndTime": self.ship_time(now_ms(), 60)?,
            "unitOfMeasurement": "metric",
            "isCustomsDeclarable": true,
            "monetaryAmount": [{ "typeCode": "declaredValue", "value": js_num_value(rupees(q.declared_paise))?, "currency": "INR" }],
            "nextBusinessDay": true,
            "packages": [{ "weight": js_num_value(kg(q.weight_grams))?, "dimensions": js_coalesce(q.dims, Some(&default_box)).cloned() }],
        });
        let data = self.call(Method::POST, "/rates", None, Some(&body), QUICK_TIMEOUT_MS).await?;
        Ok(arr_opt(js_prop(Some(&data), "products")?, "products")?.to_vec())
    }

    async fn serviceability_inner(&self, q: &Value) -> CResult<Value> {
        let country = q.get("destinationCountry");
        if is_domestic(country)? {
            return Ok(closed("DHL Express ships from India to other countries only."));
        }
        let weight = match q.get("weightGrams") {
            None | Some(Value::Null) => 500.0,
            v => num_of(v, "weightGrams")?,
        };
        let declared = num_or0(q.get("declaredValue"), "declaredValue")?;
        let products = self
            .rates(RateAsk {
                pin: q.get("destinationPincode"),
                country: str_of(country, "destinationCountry")?,
                city: q.get("destinationCity"),
                weight_grams: weight,
                declared_paise: js_round(declared * 100.0),
                dims: None,
            })
            .await?;
        if products.is_empty() {
            return Ok(closed("DHL Express offers no product to this address."));
        }
        let mut days = Vec::new();
        for p in &products {
            let n = transit_of(p)?;
            if n.is_finite() && n > 0.0 {
                days.push(n);
            }
        }
        let (min, max) = if days.is_empty() {
            (Value::Null, Value::Null)
        } else {
            (js_num_value(days.iter().cloned().fold(f64::INFINITY, f64::min))?, js_num_value(days.iter().cloned().fold(f64::NEG_INFINITY, f64::max))?)
        };
        Ok(json!({
            "provider": ID,
            "serviceable": true,
            "codAvailable": false,
            "prepaidAvailable": true,
            "minTransitDays": min,
            "maxTransitDays": max,
            "reason": null,
        }))
    }

    async fn options(&self, q: &Value) -> CResult<Vec<Value>> {
        let country = q.get("destinationCountry");
        if is_domestic(country)? {
            return Ok(vec![]);
        }
        let products = self
            .rates(RateAsk {
                pin: q.get("destinationPincode"),
                country: str_of(country, "destinationCountry")?,
                city: q.get("destinationCity"),
                weight_grams: num_of(q.get("weightGrams"), "weightGrams")?,
                declared_paise: num_of(q.get("declaredValuePaise"), "declaredValuePaise")?,
                dims: q.get("dimensionsCm"),
            })
            .await?;
        let mut out = Vec::new();
        for p in &products {
            if let Some(o) = to_option(p)? {
                out.push(o);
            }
        }
        Ok(out)
    }

    /// `buildShipmentPayload`.
    fn build_payload(&self, input: &Value) -> CResult<Value> {
        let lines = match customs_lines(input)? {
            Ok(l) => l,
            Err(missing) => return Err(cerr(Kind::Rejected, ID, missing_hs_code_message(NAME, &missing), None)),
        };
        let now = now_ms();
        let today = india_local_time(now, 0)?[..10].to_string();
        let mut items = Vec::new();
        for (i, l) in lines.iter().enumerate() {
            let w = js_num_value(kg(l.unit_weight_grams * l.quantity))?;
            items.push(json!({
                "number": i + 1,
                "description": js_slice16(l.title_str()?, 512)?,
                "price": js_num_value(rupees(l.unit_price_paise))?,
                "quantity": { "value": js_num_value(l.quantity)?, "unitOfMeasurement": "PCS" },
                "commodityCodes": [{ "typeCode": "outbound", "value": l.hs_code }],
                "exportReasonType": "permanent",
                "manufacturerCountry": l.country_of_origin,
                "weight": { "netValue": w, "grossValue": w },
            }));
        }
        let gstin = opt_str(js_prop(Some(input), "exporterGstin")?, "exporterGstin")?.map(js_trim).filter(|g| !g.is_empty());
        let from = js_prop(Some(input), "from")?.ok_or_else(|| port("input.from is missing"))?;
        let to = js_prop(Some(input), "to")?.ok_or_else(|| port("input.to is missing"))?;
        let order_no = super::courier_core::js_string(js_prop(Some(input), "orderNumber")?)?;

        let mut shipper_contact = Map::new();
        js_put(&mut shipper_contact, "phone", el(from, "phone")?);
        let from_name = str_of(el(from, "name")?, "from.name")?;
        shipper_contact.insert("companyName".into(), json!(js_slice16(from_name, 100)?));
        shipper_contact.insert("fullName".into(), json!(js_slice16(from_name, 255)?));
        let mut shipper = Map::new();
        shipper.insert("postalAddress".into(), postal_address(from, true)?);
        shipper.insert("contactInformation".into(), Value::Object(shipper_contact));
        if let Some(g) = gstin {
            shipper.insert("registrationNumbers".into(), json!([{ "typeCode": "VAT", "number": g, "issuerCountryCode": "IN" }]));
        }
        shipper.insert("typeCode".into(), json!("business"));

        let mut receiver_contact = Map::new();
        js_put(&mut receiver_contact, "phone", el(to, "phone")?);
        let to_name = str_of(el(to, "name")?, "to.name")?;
        receiver_contact.insert("companyName".into(), json!(js_slice16(to_name, 100)?));
        receiver_contact.insert("fullName".into(), json!(js_slice16(to_name, 255)?));
        let email = el(to, "email")?;
        if truthy(email) {
            receiver_contact.insert("email".into(), json!(js_slice16(str_of(email, "to.email")?, 70)?));
        }
        let receiver = json!({ "postalAddress": postal_address(to, false)?, "contactInformation": Value::Object(receiver_contact), "typeCode": "private" });

        let mut export = Map::new();
        export.insert("lineItems".into(), Value::Array(items));
        export.insert("invoice".into(), json!({ "number": order_no, "date": today }));
        export.insert("exportReason".into(), json!("Sale"));
        export.insert("exportReasonType".into(), json!("permanent"));
        if let Some(iec) = &self.iec {
            export.insert("exporter".into(), json!({ "id": iec }));
        }
        let titles = lines.iter().map(|l| l.title_str().map(str::to_string)).collect::<CResult<Vec<_>>>()?.join(", ");
        let default_box = json!({ "length": 10, "width": 10, "height": 10 });
        let service = js_prop(Some(input), "serviceId")?;
        Ok(json!({
            "plannedShippingDateAndTime": self.ship_time(now, 60)?,
            "pickup": { "isRequested": self.book_pickup },
            "productCode": if truthy(service) { service.cloned().unwrap_or(Value::Null) } else { json!(DEFAULT_PRODUCT) },
            "getRateEstimates": true,
            "accounts": [{ "typeCode": "shipper", "number": self.account_number }],
            "outputImageProperties": {
                "encodingFormat": "pdf",
                "imageOptions": [
                    { "typeCode": "label", "isRequested": true },
                    { "typeCode": "invoice", "isRequested": true, "invoiceType": "commercial" },
                ],
            },
            "customerDetails": { "shipperDetails": Value::Object(shipper), "receiverDetails": receiver },
            "content": {
                "packages": [{
                    "weight": js_num_value(kg(num_of(js_prop(Some(input), "weightGrams")?, "weightGrams")?))?,
                    "dimensions": js_coalesce(js_prop(Some(input), "dimensionsCm")?, Some(&default_box)).cloned(),
                    "customerReferences": [{ "value": format!("Order {order_no}"), "typeCode": "CU" }],
                }],
                "isCustomsDeclarable": true,
                "declaredValue": js_num_value(rupees(customs_total_paise(&lines)))?,
                "declaredValueCurrency": "INR",
                "exportDeclaration": Value::Object(export),
                "description": js_slice16(&titles, 70)?,
                "incoterm": "DAP",
                "unitOfMeasurement": "metric",
            },
        }))
    }

    async fn create_inner(&self, input: &Value) -> CResult<Value> {
        let to = js_prop(Some(input), "to")?;
        if is_domestic(js_prop(to, "country")?)? {
            return Err(cerr(Kind::Rejected, ID, "DHL Express ships from India to other countries only. Book this order with a domestic courier.", None));
        }
        if is_str(js_prop(Some(input), "paymentMode")?, "cod") {
            return Err(cerr(Kind::Rejected, ID, "DHL Express exports cannot collect cash on delivery.", None));
        }
        let payload = self.build_payload(input)?;
        let result = self.call(Method::POST, "/shipments", None, Some(&payload), BOOKING_TIMEOUT_MS).await?;
        let awb = js_prop(Some(&result), "shipmentTrackingNumber")?;
        if !truthy(awb) {
            return Err(cerr(Kind::BadResponse, ID, "DHL Express booked nothing: no waybill came back.", None));
        }
        let mut documents = Vec::new();
        for d in arr_opt(el(&result, "documents")?, "documents")? {
            let content = el(d, "content")?;
            if !truthy(content) {
                continue;
            }
            let fmt = opt_str(el(d, "imageFormat")?, "imageFormat")?.unwrap_or("PDF").to_uppercase();
            if fmt != "PDF" {
                continue;
            }
            let tc = el(d, "typeCode")?;
            let kind = if is_str(tc, "label") {
                "label"
            } else if is_str(tc, "invoice") {
                "commercial_invoice"
            } else {
                "other"
            };
            documents.push(json!({ "kind": kind, "pdfBase64": content.cloned().unwrap_or(Value::Null) }));
        }
        let charge = inr_total(arr_opt(el(&result, "shipmentCharges")?, "shipmentCharges")?)?;
        let dispatch = el(&result, "dispatchConfirmationNumber")?;
        let mut out = Map::new();
        out.insert("waybill".into(), awb.cloned().unwrap_or(Value::Null));
        out.insert("providerRef".into(), super::courier_core::js_or(dispatch, awb).cloned().unwrap_or(Value::Null));
        if !documents.is_empty() {
            out.insert("documents".into(), Value::Array(documents));
        }
        if let Some((paise, _)) = charge {
            out.insert("chargePaise".into(), js_num_value(paise)?);
        }
        Ok(Value::Object(out))
    }

    async fn track_inner(&self, waybill: &str) -> CResult<Value> {
        let path = format!("/shipments/{}/tracking", enc(waybill));
        let q = [("trackingView", "all-checkpoints".to_string()), ("levelOfDetail", "shipment".to_string())];
        let data = self.call(Method::GET, &path, Some(&q), None, QUICK_TIMEOUT_MS).await?;
        let shipments = arr_opt(js_prop(Some(&data), "shipments")?, "shipments")?;
        let shipment = find_el(shipments, |s| {
            let n = el(s, "shipmentTrackingNumber")?;
            Ok(!truthy(n) || is_str(n, waybill))
        })?;
        let Some(shipment) = shipment else {
            return Err(cerr(Kind::BadResponse, ID, "DHL Express has no record of this waybill.", None));
        };
        static OFFSET: OnceLock<regex::Regex> = OnceLock::new();
        let offset_re = OFFSET.get_or_init(|| regex::Regex::new(r"^[+-][0-9]{2}:[0-9]{2}$").expect("offset"));
        let mut events: Vec<(String, Value)> = Vec::new();
        for e in arr_opt(el(shipment, "events")?, "events")? {
            let offset = match el(e, "GMTOffset")? {
                Some(Value::String(s)) if offset_re.is_match(s) => s.clone(),
                Some(Value::Array(_)) => return Err(port("GMTOffset is a list")),
                _ => "+05:30".to_string(),
            };
            let date = super::courier_core::js_string(Some(js_coalesce(el(e, "date")?, None).unwrap_or(&json!("1970-01-01"))))?;
            let time = super::courier_core::js_string(Some(js_coalesce(el(e, "time")?, None).unwrap_or(&json!("00:00:00"))))?;
            let at = iso_ms(parse_js_date(&format!("{date}T{time}{offset}"))?)?;
            let area = el(e, "serviceArea")?;
            let first = match area {
                Some(Value::Array(a)) => a.first(),
                Some(Value::Object(m)) => m.get("0"),
                _ => None,
            };
            let place = js_oprop(first, "description");
            let tc = el(e, "typeCode")?;
            let desc = super::courier_core::js_or(super::courier_core::js_or(el(e, "description")?, tc), None).cloned().unwrap_or_else(|| json!(""));
            let mut ev = Map::new();
            ev.insert("at".into(), json!(at));
            ev.insert("status".into(), json!(map_event(tc)?));
            ev.insert("description".into(), desc);
            if truthy(place) {
                ev.insert("location".into(), place.cloned().unwrap_or(Value::Null));
            }
            events.push((at, Value::Object(ev)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let status = events.last().and_then(|(_, e)| e.get("status").cloned()).unwrap_or_else(|| json!("created"));
        let mut out = Map::new();
        out.insert("waybill".into(), json!(waybill));
        out.insert("status".into(), status);
        out.insert("events".into(), Value::Array(events.into_iter().map(|(_, e)| e).collect()));
        out.insert("trackingUrl".into(), json!(format!("https://www.dhl.com/in-en/home/tracking/tracking-express.html?submit=1&tracking-id={}", enc(waybill))));
        let est = el(shipment, "estimatedDeliveryDate")?;
        if truthy(est) {
            out.insert("expectedDate".into(), json!(js_slice16(str_of(est, "estimatedDeliveryDate")?, 10)?));
        }
        Ok(Value::Object(out))
    }

    async fn cancel_inner(&self, r: &str) -> CResult<()> {
        let b = r.as_bytes();
        let ok = b.len() > 3 && b[..3].iter().all(u8::is_ascii_alphabetic) && b[3..].iter().all(u8::is_ascii_digit);
        if !ok {
            return Ok(());
        }
        let q = [("requestorName", "Store admin".to_string()), ("reason", "Order shipment cancelled".to_string())];
        self.call(Method::DELETE, &format!("/pickups/{}", enc(r)), Some(&q), None, QUICK_TIMEOUT_MS).await?;
        Ok(())
    }

    async fn verify_inner(&self) -> CResult<Value> {
        let q = [
            ("type", "pickup".to_string()),
            ("countryCode", "IN".to_string()),
            ("postalCode", self.origin_pincode.clone()),
            ("cityName", self.origin_city.clone()),
        ];
        match self.call(Method::GET, "/address-validate", Some(&q), None, QUICK_TIMEOUT_MS).await {
            Ok(_) => Ok(json!({
                "ok": true,
                "message": format!("Connected to DHL Express ({}). Pickup PIN {} checks out.", if self.live { "live" } else { "test" }, self.origin_pincode),
            })),
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                "ok": false,
                "message": "DHL Express did not accept this API key and secret. Copy both again from your app on developer.dhl.com, and check Test or Live matches the keys.",
            })),
            Err(CourierErr::Courier { kind: Kind::Rejected, message, .. }) => Ok(json!({ "ok": false, "message": format!("{message} Check the origin PIN code and city.") })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(e) => Err(e),
        }
    }
}

fn t(e: CourierErr) -> CourierErr {
    tag(ID, e)
}

impl Courier for Dhl {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        NAME
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "coverage" => Some(json!("international")),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions")
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move { self.serviceability_inner(q).await.map_err(t) })
    }
    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(async move { self.options(q).await.map_err(t) })
    }
    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let options = self.options(q).await.map_err(t)?;
            let mut min: Option<&Value> = None;
            for o in &options {
                let p = o.get("pricePaise").and_then(Value::as_f64).unwrap_or(f64::NAN);
                if min.map_or(true, |m| p < m.get("pricePaise").and_then(Value::as_f64).unwrap_or(f64::NAN)) {
                    min = Some(o);
                }
            }
            Ok(min.map(|c| json!({ "pricePaise": c["pricePaise"], "minTransitDays": c["minTransitDays"], "maxTransitDays": c["maxTransitDays"] })))
        })
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move { self.create_inner(input).await.map_err(t) })
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move { self.track_inner(waybill).await.map_err(t) })
    }
    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move { self.cancel_inner(waybill).await.map_err(t) })
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move { self.verify_inner().await.map_err(t) })
    }
}
