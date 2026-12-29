//! ShipGlobal (packages/shipping-shipglobal): `validateConfig`, `checkServiceability`, live rates
//! (`quoteOptions`, `quoteRate`), `getLabel`, `track`, `cancel`, `cancelSavedOrder`
//! (`takeBackSavedOrder` of `./booking`) and `verifyCredentials`. Every call is a POST to the
//! vendor API with HTTP Basic auth, read by `ShipglobalProvider.call` (its own error mapping, not
//! `courierFetch`).
//!
//! `createShipment` answers its two refusals (an order at home, COD) and otherwise hands back
//! before anything is sent: the booking (`bookWithShipglobal`) remembers and forgets saved orders
//! through `input.saveOrder` / `input.forgetOrder`, callbacks into core's database that the Rust
//! `Courier` contract (input as a JSON value) does not carry.
//!
//! A value TS would throw a TypeError on (`.trim()` of a number, a property of null) hands back
//! (`Port`). Where `ShipglobalProvider.call` itself would throw something that is not a
//! `CourierError` (a TypeError in `reasonOf`, the body read timing out), the Port carries
//! [`THROWN`], so `standingOf`, whose `catch` takes any error as "unknown", can read it as TS does.

use super::courier_core::{
    js_json, js_num_str, js_num_value, js_oprop, js_put, js_round, js_trim, js_ws, mark_sent, request, truthy, valid_pincode, CResult, Courier,
    CourierErr, Factory, Fut, Kind,
};
use base64::Engine;
use chrono::{NaiveDate, NaiveTime, TimeZone, Utc};
use reqwest::Method;
use serde_json::{json, Map, Value};

const ID: &str = "shipglobal";
const LABEL: &str = "ShipGlobal";
/// GST ShipGlobal adds on top of the rates its API returns (`SHIPGLOBAL_GST_PERCENT`).
const SHIPGLOBAL_GST_PERCENT: f64 = 18.0;
/// `SHIPGLOBAL_API_URL`.
const API_URL: &str = "https://app.shipglobal.in";
/// `SHIPGLOBAL_TRACKING_PAGE`.
const TRACKING_PAGE: &str = "https://shipglobal.in/tracking/";
/// `SHIPGLOBAL_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "tracking", "cancel", "international"];
/// `SHIPGLOBAL_SERVICES` codes.
const SERVICES: &[&str] = &["ShipGlobal Direct", "ShipGlobal First Class", "ShipGlobal Premium", "UPS Promotional", "UPS", "Fedex"];
/// `SHIPGLOBAL_DEFAULT_SERVICE`.
const DEFAULT_SERVICE: &str = "ShipGlobal Direct";
/// `QUICK_TIMEOUT_MS`.
const QUICK_TIMEOUT_MS: u64 = 10_000;
/// `AUTH_ERROR_CODE`.
const AUTH_ERROR_CODE: &str = "EA_401";
const REFUSED_LOGIN: &str = "ShipGlobal did not accept this API username or password. Copy them again from ShipGlobal › Settings › API.";
/// `ONLY_CREATED` of `./booking`.
const ONLY_CREATED: &str = "SGE_001";
/// The mark on a Port where TS throws an error that is not a `CourierError`.
const THROWN: &str = "shipglobal: TS throws a non-courier error: ";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[
            ("username", false),
            ("password", true),
            ("addressNickname", false),
            ("customerNickname", false),
            ("originPincode", false),
            ("originCity", false),
            ("iec", false),
            ("iossNumber", false),
            ("service", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

#[allow(dead_code)]
struct Shipglobal {
    username: String,
    password: String,
    address_nickname: Option<String>,
    customer_nickname: Option<String>,
    origin_pincode: String,
    origin_city: String,
    iec: Option<String>,
    ioss_number: Option<String>,
    service: &'static str,
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("shipglobal: {}", why.into()))
}

fn thrown(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("{THROWN}{}", why.into()))
}

fn fail(kind: Kind, message: impl Into<String>, status: Option<u16>) -> CourierErr {
    CourierErr::Courier { kind, provider: ID.to_string(), message: message.into(), status, detail: None, reason: None }
}

// ---- validateConfig ---------------------------------------------------------------------------

/// `serviceOrDefault`.
fn service_or_default(raw: Option<&str>) -> &'static str {
    let v = js_trim(raw.unwrap_or("")).to_lowercase();
    SERVICES.iter().find(|c| c.to_lowercase() == v).copied().unwrap_or(DEFAULT_SERVICE)
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors = Vec::new();
    // `(r.username ?? r.email)?.trim() ?? ''`.
    let user_v = match raw.get("username") {
        None | Some(Value::Null) => raw.get("email"),
        v => v,
    };
    let username = js_trim(user_v.and_then(Value::as_str).unwrap_or("")).to_string();
    if username.is_empty() {
        errors.push("API username is required".to_string());
    }
    if !truthy(raw.get("password")) {
        errors.push("API password is required".into());
    }
    if !valid_pincode(s("originPincode").map(js_trim)) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if t("originCity").is_empty() {
        errors.push("origin city is required".into());
    }
    let iec = t("iec");
    if !iec.is_empty() && !(iec.len() == 10 && iec.bytes().all(|b| b.is_ascii_alphanumeric())) {
        errors.push("IEC must be 10 letters or digits".into());
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let optional = |k: &str| Some(t(k)).filter(|v| !v.is_empty());
    let ioss = t("iossNumber");
    let service = if t("service").is_empty() { DEFAULT_SERVICE } else { service_or_default(s("service")) };
    Ok(Box::new(Shipglobal {
        username,
        password: s("password").unwrap_or("").to_string(),
        address_nickname: optional("addressNickname"),
        customer_nickname: optional("customerNickname"),
        origin_pincode: t("originPincode"),
        origin_city: t("originCity"),
        iec: (!iec.is_empty()).then(|| iec.to_uppercase()),
        ioss_number: (!ioss.is_empty()).then(|| ioss.to_uppercase()),
        service,
    }))
}

// ---- JS helpers -------------------------------------------------------------------------------

/// `String(v)` / a template literal of a JSON value, objects and lists included.
fn tpl(v: Option<&Value>) -> CResult<String> {
    Ok(match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => js_num_str(n.as_f64().unwrap_or(f64::NAN))?,
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(_)) => "[object Object]".into(),
        Some(Value::Array(a)) => {
            let mut parts = Vec::with_capacity(a.len());
            for x in a {
                parts.push(if x.is_null() { String::new() } else { tpl(Some(x))? });
            }
            parts.join(",")
        }
    })
}

/// `v?.trim()` where `v` is read as text: None for undefined/null, a TypeError (Port) otherwise.
fn trim_opt(v: Option<&Value>, what: &str) -> CResult<Option<String>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(js_trim(s).to_string())),
        Some(_) => Err(port(format!("{what} is not text (.trim() is a TypeError in TS)"))),
    }
}

/// `isDomesticCountry`.
fn is_domestic(country: Option<&Value>) -> CResult<bool> {
    let c = trim_opt(country, "the country")?.map(|c| c.to_uppercase()).unwrap_or_default();
    Ok(c.is_empty() || c == "IN" || c == "IND" || c == "INDIA")
}

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// `cancell?ed\b` (case-insensitive) at byte `at`: the end of the match.
fn cancel_word_at(s: &[u8], at: usize) -> Option<usize> {
    let rest = s.get(at..)?;
    for w in [&b"cancelled"[..], &b"canceled"[..]] {
        if rest.len() >= w.len() && rest[..w.len()].eq_ignore_ascii_case(w) {
            let end = at + w.len();
            if s.get(end).map_or(true, |b| !is_word(*b)) {
                return Some(end);
            }
        }
    }
    None
}

/// `/\bcancell?ed\b/i.test(s)` (ASCII word boundaries and case, as a JS regex without `u`).
fn cancelled_re(s: &str) -> bool {
    let b = s.as_bytes();
    (0..b.len()).any(|i| (i == 0 || !is_word(b[i - 1])) && cancel_word_at(b, i).is_some())
}

/// `/^(order|shipment)?\s*cancell?ed\b/i.test(s)`.
fn cancelled_comment(s: &str) -> bool {
    let skip_ws = |from: usize| -> usize {
        let mut i = from;
        for c in s[from..].chars() {
            if !js_ws(c) {
                break;
            }
            i += c.len_utf8();
        }
        i
    };
    let b = s.as_bytes();
    for w in [&b"order"[..], &b"shipment"[..]] {
        if b.len() >= w.len() && b[..w.len()].eq_ignore_ascii_case(w) && cancel_word_at(b, skip_ws(w.len())).is_some() {
            return true;
        }
    }
    cancel_word_at(b, skip_ws(0)).is_some()
}

/// `/^SGE_(00\d|10[1-3])$/` on an uppercased code.
fn not_collected(c: &str) -> bool {
    let b = c.as_bytes();
    b.len() == 7 && c.starts_with("SGE_") && ((b[4] == b'0' && b[5] == b'0' && b[6].is_ascii_digit()) || (b[4] == b'1' && b[5] == b'0' && (b'1'..=b'3').contains(&b[6])))
}

/// `statusOfEvent`.
fn status_of_event(code: Option<&str>) -> &'static str {
    let c = js_trim(code.unwrap_or("")).to_uppercase();
    match c.as_str() {
        "SGE_304" => "delivered",
        "SGE_303" | "SGE_501" => "out_for_delivery",
        "SGE_502" | "SGE_504" => "rto",
        "SGE_104" => "picked_up",
        _ if not_collected(&c) => "created",
        _ => "in_transit",
    }
}

/// `kg`: grams to the kilogram text ShipGlobal takes.
fn kg(grams: f64) -> CResult<String> {
    let r = js_round(grams);
    let m = if r.is_nan() { f64::NAN } else { r.max(1.0) };
    js_num_str(m / 1000.0)
}

/// `transitDays`.
fn transit_days(text: Option<&Value>) -> CResult<(Value, Value)> {
    let t = match text {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err(port("transit_time is not text (.match is a TypeError in TS)")),
    };
    let mut nums: Vec<f64> = Vec::new();
    let mut cur = String::new();
    for ch in t.chars().chain(std::iter::once(' ')) {
        if ch.is_ascii_digit() {
            cur.push(ch);
        } else if !cur.is_empty() {
            nums.push(cur.parse::<f64>().unwrap_or(f64::NAN));
            cur.clear();
        }
    }
    if nums.is_empty() {
        return Ok((Value::Null, Value::Null));
    }
    let min = nums.iter().copied().fold(f64::INFINITY, f64::min);
    let max = nums.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    Ok((js_num_value(min)?, js_num_value(max)?))
}

/// `billedGrams`.
fn billed_grams(weight: Option<&Value>, unit: Option<&Value>) -> CResult<Value> {
    let Some(w) = weight.and_then(Value::as_f64) else { return Ok(Value::Null) };
    let kg_unit = trim_opt(unit, "billed_weight_unit")?.is_some_and(|u| u.to_uppercase() == "KG");
    js_num_value(if kg_unit { js_round(w * 1000.0) } else { js_round(w) })
}

/// `carrierOf`: `^ups\b`, `^fedex\b`, `^dhl\b` (ASCII, case-insensitive).
fn carrier_of(title: &str) -> Value {
    let b = title.as_bytes();
    for (w, name) in [(&b"ups"[..], "UPS"), (&b"fedex"[..], "FedEx"), (&b"dhl"[..], "DHL")] {
        if b.len() >= w.len() && b[..w.len()].eq_ignore_ascii_case(w) && b.get(w.len()).map_or(true, |x| !is_word(*x)) {
            return json!(name);
        }
    }
    Value::Null
}

/// `eventInstant`: "2023-10-03 10:46:11", read as India time.
fn event_instant(raw: Option<&Value>) -> CResult<Option<String>> {
    let s = trim_opt(raw, "awb_history_datetime")?.unwrap_or_default();
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| b.get(r.clone()).is_some_and(|x| x.iter().all(u8::is_ascii_digit));
    let shape = (b.len() == 16 || b.len() == 19)
        && digits(0..4)
        && b[4] == b'-'
        && digits(5..7)
        && b[7] == b'-'
        && digits(8..10)
        && (b[10] == b' ' || b[10] == b'T')
        && digits(11..13)
        && b[13] == b':'
        && digits(14..16)
        && (b.len() == 16 || (b[16] == b':' && digits(17..19)));
    if !shape {
        return Ok(None);
    }
    let n = |r: std::ops::Range<usize>| s[r].parse::<u32>().unwrap_or(0);
    let (y, mo, d, h, mi) = (n(0..4), n(5..7), n(8..10), n(11..13), n(14..16));
    let sec = if b.len() == 19 { n(17..19) } else { 0 };
    // Out of range in every engine's ISO reader: Invalid Date, so null.
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 24 || mi > 59 || sec > 59 {
        return Ok(None);
    }
    let (Some(date), Some(time)) = (NaiveDate::from_ymd_opt(y as i32, mo, d), NaiveTime::from_hms_opt(h, mi, sec)) else {
        return Err(port(format!("a scan time engines read differently: {s}")));
    };
    let utc = Utc.from_utc_datetime(&date.and_time(time)) - chrono::Duration::minutes(330);
    if utc.format("%Y").to_string().len() != 4 || utc.timestamp() < -62_135_596_800 {
        return Err(port("a scan time before year 1"));
    }
    Ok(Some(utc.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()))
}

/// `reasonOf`: `(a.error || a.msg || a.message || '').trim()`.
fn reason_of(a: &Value) -> CResult<String> {
    for k in ["error", "msg", "message"] {
        let v = js_oprop(Some(a), k);
        if truthy(v) {
            return match v {
                Some(Value::String(s)) => Ok(js_trim(s).to_string()),
                _ => Err(thrown(format!("{k} is not text (.trim() in reasonOf)"))),
            };
        }
    }
    Ok(String::new())
}

/// `{ tracking: number }` (a key whose value is undefined is left out of the JSON).
fn tracking_body(number: Option<&Value>) -> Value {
    let mut m = Map::new();
    js_put(&mut m, "tracking", number);
    Value::Object(m)
}

// ---- The provider -----------------------------------------------------------------------------

struct RateOpt {
    service_id: String,
    price: f64,
    min: Value,
    max: Value,
    value: Value,
}

impl Shipglobal {
    /// `ShipglobalProvider.call`.
    async fn call(&self, path: &str, body: &Value, timeout_ms: u64) -> CResult<Value> {
        let text_body = js_json(body)?;
        let token = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", self.username, self.password));
        let req = request(Method::POST, &format!("{API_URL}{path}"))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .header("Authorization", format!("Basic {token}"))
            .body(text_body)
            .timeout(std::time::Duration::from_millis(timeout_ms));
        mark_sent();
        let res = match req.send().await {
            Ok(r) => r,
            Err(e) if e.is_timeout() => return Err(fail(Kind::Timeout, format!("ShipGlobal did not answer within {timeout_ms}ms."), None)),
            Err(_) => return Err(fail(Kind::Unavailable, "Could not reach ShipGlobal.", None)),
        };
        let status = res.status().as_u16();
        if (300..400).contains(&status) {
            return Err(port(format!("HTTP {status}: fetch follows redirects")));
        }
        let bytes = match res.bytes().await {
            Ok(b) => b,
            Err(e) if e.is_timeout() => return Err(thrown("the body read timed out (TimeoutError)")),
            Err(_) => return Err(thrown("the body could not be read")),
        };
        // `res.text()`: UTF-8 with bad sequences replaced and a leading BOM dropped.
        let text = String::from_utf8_lossy(&bytes);
        let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
        let parsed: Option<Value> = if text.is_empty() {
            Some(Value::Object(Map::new()))
        } else {
            match serde_json::from_str::<Value>(text) {
                Ok(v) => Some(v).filter(|v| truthy(Some(v))),
                Err(e) => {
                    let m = e.to_string();
                    if m.contains("surrogate") || m.contains("recursion") || m.contains("out of range") {
                        return Err(port(format!("JSON.parse may read this body: {m}")));
                    }
                    None
                }
            }
        };
        let ok = (200..300).contains(&status);
        if let Some(p) = &parsed {
            let code = js_oprop(Some(p), "error_code");
            if status == 401 || status == 403 || code == Some(&json!(AUTH_ERROR_CODE)) {
                let said = reason_of(p)?;
                let ec = if truthy(code) { format!(" {}", tpl(code)?) } else { String::new() };
                let quoted = if said.is_empty() { String::new() } else { format!(": \"{said}\"") };
                return Err(fail(Kind::Auth, format!("{REFUSED_LOGIN} ShipGlobal answered HTTP {status}{ec}{quoted}."), Some(status)));
            }
        }
        if parsed.is_none() && (status == 401 || status == 403) {
            return Err(fail(
                Kind::Unavailable,
                format!("ShipGlobal's server turned our request away (HTTP {status}, not a login answer). Ask ShipGlobal whether they block requests from our server's address."),
                Some(status),
            ));
        }
        if status == 429 {
            return Err(fail(Kind::RateLimited, "ShipGlobal is rate limiting us.", Some(status)));
        }
        let Some(parsed) = parsed else {
            let kind = if !ok && status < 500 {
                Kind::Rejected
            } else if ok {
                Kind::BadResponse
            } else {
                Kind::Unavailable
            };
            let message = if ok { "ShipGlobal returned a non-JSON body.".to_string() } else { format!("ShipGlobal returned HTTP {status}.") };
            return Err(fail(kind, message, Some(status)));
        };
        if !ok || js_oprop(Some(&parsed), "success") == Some(&Value::Bool(false)) {
            let reason = reason_of(&parsed)?;
            let kind = if status >= 500 { Kind::Unavailable } else { Kind::Rejected };
            let message = if reason.is_empty() { format!("ShipGlobal returned HTTP {status}.") } else { format!("ShipGlobal: {reason}") };
            return Err(fail(kind, message, Some(status)));
        }
        Ok(parsed)
    }

    /// `quoteOptions`.
    async fn options(&self, q: &Value) -> CResult<Vec<RateOpt>> {
        if is_domestic(q.get("destinationCountry"))? || q.get("paymentMode") == Some(&json!("cod")) {
            return Ok(vec![]);
        }
        let weight = super::courier_core::js_number(q.get("weightGrams"))?;
        let country = trim_opt(q.get("destinationCountry"), "destinationCountry")?.unwrap_or_default().to_uppercase();
        let postcode = match q.get("destinationPincode") {
            Some(Value::String(s)) => js_trim(s).to_string(),
            _ => return Err(port("destinationPincode is not text (.trim() is a TypeError in TS)")),
        };
        let body = json!({ "package_weight": kg(weight)?, "country_iso_code_2": country, "postcode": postcode });
        let data = self.call("/apiv1/rates/calculate", &body, QUICK_TIMEOUT_MS).await?;
        let currency = match js_oprop(Some(&data), "currency") {
            None | Some(Value::Null) => "INR".to_string(),
            Some(Value::String(s)) => s.to_uppercase(),
            Some(_) => return Err(port("currency is not text")),
        };
        if currency != "INR" {
            return Ok(vec![]);
        }
        let chargeable = billed_grams(js_oprop(Some(&data), "billed_weight"), js_oprop(Some(&data), "billed_weight_unit"))?;
        let services: &[Value] = match js_oprop(Some(&data), "services") {
            None | Some(Value::Null) => &[],
            Some(Value::Array(a)) => a,
            Some(_) => return Err(port("services is not a list (.flatMap is a TypeError in TS)")),
        };
        let mut out = Vec::new();
        for s in services {
            if s.is_null() {
                return Err(port("a service is null"));
            }
            let Some(title) = trim_opt(js_oprop(Some(s), "title"), "a service title")? else { continue };
            if title.is_empty() {
                continue;
            }
            let price_v = js_oprop(Some(s), "price");
            let freight_v = js_oprop(price_v, "logistic_fee");
            let total_v = match js_oprop(Some(s), "subtotal_fee") {
                None | Some(Value::Null) => freight_v,
                v => v,
            };
            let Some(total) = total_v.and_then(Value::as_f64) else { continue };
            // ShipGlobal's figures leave out GST: 18% is added as its own line (shipglobal.ts).
            let base = js_round(total * 100.0);
            let gst = js_round(base * SHIPGLOBAL_GST_PERCENT / 100.0);
            let price = base + gst;
            let freight = freight_v.and_then(Value::as_f64).map(|f| js_round(f * 100.0));
            let mut charges = Vec::new();
            match freight {
                Some(f) => {
                    charges.push(json!({ "kind": "freight", "pricePaise": js_num_value(f)? }));
                    if base > f {
                        charges.push(json!({ "kind": "other", "pricePaise": js_num_value(base - f)? }));
                    }
                }
                None => charges.push(json!({ "kind": "other", "pricePaise": js_num_value(base)? })),
            }
            charges.push(json!({ "kind": "gst", "pricePaise": js_num_value(gst)? }));
            let (min, max) = transit_days(js_oprop(Some(s), "transit_time"))?;
            let mut o = Map::new();
            o.insert("serviceId".into(), json!(title));
            o.insert("serviceLabel".into(), json!(title));
            o.insert("carrier".into(), carrier_of(&title));
            o.insert("pricePaise".into(), js_num_value(price)?);
            o.insert("minTransitDays".into(), min.clone());
            o.insert("maxTransitDays".into(), max.clone());
            o.insert("codAvailable".into(), json!(false));
            o.insert("charges".into(), Value::Array(charges));
            o.insert("chargeableWeightGrams".into(), chargeable.clone());
            out.push(RateOpt { service_id: title, price, min, max, value: Value::Object(o) });
        }
        Ok(out)
    }

    /// `standingOf` of `./booking`: how a saved order stands, from tracking.
    async fn standing_of(&self, number: Option<&Value>) -> CResult<&'static str> {
        let data = match self.call("/apiv1/tools/tracking", &tracking_body(number), QUICK_TIMEOUT_MS).await {
            Ok(d) => d,
            Err(e) => {
                let said = match &e {
                    CourierErr::Courier { kind: Kind::Rejected, message, .. } => message.clone(),
                    CourierErr::Port(w) if !w.starts_with(THROWN) => return Err(e),
                    _ => String::new(),
                };
                return Ok(if cancelled_re(&said) { "cancelled" } else { "unknown" });
            }
        };
        let inner = js_oprop(Some(&data), "data");
        let scans: &[Value] = match js_oprop(inner, "awbEvents") {
            None | Some(Value::Null) => &[],
            Some(Value::Array(a)) => a,
            Some(_) => return Err(port("awbEvents is not a list")),
        };
        let info_status = match js_oprop(js_oprop(inner, "awbInfo"), "status") {
            None | Some(Value::Null) => String::new(),
            v => tpl(v)?,
        };
        if cancelled_re(&info_status) {
            return Ok("cancelled");
        }
        for e in scans {
            if e.is_null() {
                return Err(port("a tracking scan is null"));
            }
            let comment = match js_oprop(Some(e), "awb_history_comment") {
                None | Some(Value::Null) => String::new(),
                v => tpl(v)?,
            };
            if cancelled_comment(&comment) {
                return Ok("cancelled");
            }
        }
        let mut codes = Vec::new();
        for e in scans {
            let c = trim_opt(js_oprop(Some(e), "awb_event_code"), "awb_event_code")?.unwrap_or_default().to_uppercase();
            if !c.is_empty() {
                codes.push(c);
            }
        }
        if codes.iter().any(|c| !not_collected(c)) {
            return Ok("collected");
        }
        Ok(if codes.iter().any(|c| c != ONLY_CREATED) { "paid" } else { "unknown" })
    }

    async fn track_inner(&self, waybill: &str) -> CResult<Value> {
        let data = self.call("/apiv1/tools/tracking", &json!({ "tracking": waybill }), QUICK_TIMEOUT_MS).await?;
        let scans: &[Value] = match js_oprop(js_oprop(Some(&data), "data"), "awbEvents") {
            None | Some(Value::Null) => &[],
            Some(Value::Array(a)) => a,
            Some(_) => return Err(port("awbEvents is not a list (.flatMap is a TypeError in TS)")),
        };
        let mut events: Vec<(String, String, Value)> = Vec::new();
        for e in scans {
            if e.is_null() {
                return Err(port("a tracking scan is null"));
            }
            let Some(at) = event_instant(js_oprop(Some(e), "awb_history_datetime"))? else { continue };
            let location = trim_opt(js_oprop(Some(e), "awb_history_location"), "awb_history_location")?;
            let code = trim_opt(js_oprop(Some(e), "awb_event_code"), "awb_event_code")?;
            let raw_code = match js_oprop(Some(e), "awb_event_code") {
                Some(Value::String(s)) => s.clone(),
                _ => String::new(),
            };
            let status = status_of_event(code.as_deref());
            let comment = trim_opt(js_oprop(Some(e), "awb_history_comment"), "awb_history_comment")?.unwrap_or_default();
            let description = if comment.is_empty() { raw_code } else { comment };
            let mut ev = Map::new();
            ev.insert("at".into(), json!(at));
            ev.insert("status".into(), json!(status));
            ev.insert("description".into(), json!(description));
            if let Some(l) = location.filter(|l| !l.is_empty()) {
                ev.insert("location".into(), json!(l));
            }
            events.push((at, status.to_string(), Value::Object(ev)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let status = events.last().map(|e| e.1.clone()).unwrap_or_else(|| "created".to_string());
        let mut out = Map::new();
        out.insert("waybill".into(), json!(waybill));
        out.insert("status".into(), json!(status));
        out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.2).collect()));
        out.insert("trackingUrl".into(), json!(TRACKING_PAGE));
        Ok(Value::Object(out))
    }

    async fn label_inner(&self, waybill: &str) -> CResult<Vec<u8>> {
        let label = self.call("/apiv1/order/getLabel", &json!({ "tracking": waybill, "label": true }), QUICK_TIMEOUT_MS).await?;
        let l = js_oprop(Some(&label), "label");
        if !truthy(l) {
            return Err(fail(Kind::BadResponse, "ShipGlobal returned no label for this parcel.", None));
        }
        let Some(Value::String(b64)) = l else { return Err(port("label is not text (Buffer.from)")) };
        let cleaned: String = b64.chars().filter(|c| !matches!(c, ' ' | '\t' | '\n' | '\r')).collect();
        let engines = [&base64::engine::general_purpose::STANDARD, &base64::engine::general_purpose::STANDARD_NO_PAD];
        engines.iter().find_map(|e| e.decode(&cleaned).ok()).ok_or_else(|| port("label is not strict base64 (Buffer.from reads it loosely)"))
    }
}

impl Courier for Shipglobal {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "coverage" => Some(json!("international")),
            "tracksManually" => Some(json!(false)),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions" | "getLabel" | "cancelSavedOrder")
    }

    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let abroad = !is_domestic(q.get("destinationCountry"))?;
            Ok(json!({
                "provider": ID,
                "serviceable": abroad,
                "codAvailable": false,
                "prepaidAvailable": abroad,
                "minTransitDays": null,
                "maxTransitDays": null,
                "reason": if abroad { Value::Null } else { json!("ShipGlobal ships from India to other countries only.") },
            }))
        })
    }

    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(async move { Ok(self.options(q).await?.into_iter().map(|o| o.value).collect()) })
    }

    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let options = self.options(q).await?;
            if options.is_empty() {
                return Ok(None);
            }
            let want = self.service.to_lowercase();
            let pick = match options.iter().find(|o| o.service_id.to_lowercase() == want) {
                Some(p) => p,
                None => options.iter().skip(1).fold(&options[0], |a, b| if b.price < a.price { b } else { a }),
            };
            Ok(Some(json!({ "pricePaise": js_num_value(pick.price)?, "minTransitDays": pick.min, "maxTransitDays": pick.max })))
        })
    }

    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let to = super::courier_core::js_prop(Some(input), "to")?;
            let country = super::courier_core::js_prop(to, "country")?;
            if is_domestic(country)? {
                return Err(fail(Kind::Rejected, "ShipGlobal ships from India to other countries only. Book this order with a domestic courier.", None));
            }
            if input.get("paymentMode") == Some(&json!("cod")) {
                return Err(fail(Kind::Rejected, "ShipGlobal exports cannot collect cash on delivery.", None));
            }
            Err(port("createShipment remembers saved orders through input.saveOrder / input.forgetOrder, callbacks the Rust contract does not carry"))
        })
    }

    fn cancel_saved_order<'a>(&'a self, saved: &'a Value) -> Fut<'a, String> {
        Box::pin(async move {
            let number = super::courier_core::js_prop(Some(saved), "number")?;
            let standing = self.standing_of(number).await?;
            if standing == "cancelled" {
                return Ok("cancelled".to_string());
            }
            if standing != "unknown" {
                return Ok("paid".to_string());
            }
            self.call("/apiv1/order/cancelRefundOrder", &tracking_body(number), QUICK_TIMEOUT_MS).await?;
            Ok("cancelled".to_string())
        })
    }

    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(self.track_inner(waybill))
    }

    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move {
            self.call("/apiv1/order/cancelRefundOrder", &json!({ "tracking": waybill }), QUICK_TIMEOUT_MS).await?;
            Ok(())
        })
    }

    fn get_label<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, Vec<u8>> {
        Box::pin(self.label_inner(waybill))
    }

    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move {
            let body = json!({ "package_weight": "0.5", "country_iso_code_2": "US", "postcode": "10001" });
            match self.call("/apiv1/rates/calculate", &body, QUICK_TIMEOUT_MS).await {
                Ok(_) => Ok(json!({ "ok": true, "message": format!("Connected to ShipGlobal. Live rates work; labels default to {}.", self.service) })),
                Err(CourierErr::Courier { kind: Kind::Auth, message, .. }) => Ok(json!({ "ok": false, "message": message })),
                Err(CourierErr::Courier { kind: Kind::Rejected, message, .. }) => Ok(json!({ "ok": true, "message": format!("Connected to ShipGlobal. {message}") })),
                Err(CourierErr::Courier { message, .. }) => {
                    Ok(json!({ "ok": false, "message": format!("Could not check the ShipGlobal login: {message} Try again in a minute.") }))
                }
                Err(e) => Err(e),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mapping() {
        assert_eq!(kg(500.0).ok().as_deref(), Some("0.5"));
        assert_eq!(kg(20.0).ok().as_deref(), Some("0.02"));
        assert_eq!(kg(0.2).ok().as_deref(), Some("0.001"));
        assert_eq!(status_of_event(Some(" sge_304 ")), "delivered");
        assert_eq!(status_of_event(Some("SGE_005")), "created");
        assert_eq!(status_of_event(Some("SGE_102")), "created");
        assert_eq!(status_of_event(Some("SGE_105")), "in_transit");
        assert_eq!(carrier_of("UPS Promotional"), json!("UPS"));
        assert_eq!(carrier_of("UPSX"), Value::Null);
        assert_eq!(carrier_of("Fedex"), json!("FedEx"));
        assert_eq!(transit_days(Some(&json!("4 - 7 Days"))).ok(), Some((json!(4), json!(7))));
        assert_eq!(transit_days(Some(&json!("soon"))).ok(), Some((Value::Null, Value::Null)));
    }

    #[test]
    fn instants_and_words() {
        assert_eq!(event_instant(Some(&json!("2023-10-03 10:46:11"))).ok().flatten().as_deref(), Some("2023-10-03T05:16:11.000Z"));
        assert_eq!(event_instant(Some(&json!("2023-10-03 10:46"))).ok().flatten().as_deref(), Some("2023-10-03T05:16:00.000Z"));
        assert_eq!(event_instant(Some(&json!("03-10-2023 10:46"))).ok().flatten(), None);
        assert_eq!(event_instant(Some(&json!("2023-13-03 10:46"))).ok().flatten(), None);
        assert!(cancelled_re("Order Cancelled"));
        assert!(!cancelled_re("uncancelled"));
        assert!(cancelled_comment("Shipment  canceled by seller"));
        assert!(cancelled_comment(" cancelled"));
        assert!(!cancelled_comment("Order was cancelled"));
        assert_eq!(service_or_default(Some(" fedex ")), "Fedex");
        assert_eq!(service_or_default(Some("old")), DEFAULT_SERVICE);
    }
}
