//! Delhivery (packages/shipping-delhivery): `validateConfig`, serviceability (PIN code lookup,
//! embargo check, transit days), rates (`quoteRate`, `quoteOptions`), booking (`reserveWaybill`
//! + `createShipment`, `createReturnPickup`), the label (`getLabel`), the pickup request
//! (`schedulePickup`), tracking (`trackMany`, `track`), Cancel Order (`/api/p/edit`), the
//! failed-delivery answer (`/api/p/update`) and `verifyCredentials`.
//!
//! Not ported (the flow hands back): the webhook (`parseWebhook`). Odd answer shapes TS reads
//! loosely (a number where a string belongs, a `null` package, a non-integer paise amount) hand
//! back before anything is sent; after a booking or pickup request was sent they become a plain
//! error instead, so TS never books twice.

use super::courier_core::{courier_fetch, courier_json, enc, request, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS};
use base64::Engine;
use chrono::{NaiveDate, TimeZone, Utc};
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

const ID: &str = "delhivery";
const BASE_URL: &str = "https://track.delhivery.com";
const TRACK_BATCH: usize = 50;
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "pickup", "tracking", "webhook", "cancel", "ndr", "reverse_pickup", "rto_after_pickup"];

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: "Delhivery",
        fields: &[("apiToken", true), ("clientName", false), ("pickupLocationName", false), ("originPincode", false), ("baseUrl", false), ("expressMode", false), ("webhookSecret", true)],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct Delhivery {
    token: String,
    base: String,
    client_name: String,
    pickup_location: String,
    mode: &'static str,
}

fn js_trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

/// `isValidPincode`: six digits, not starting with 0.
fn valid_pincode(s: &str) -> bool {
    s.len() == 6 && s.bytes().all(|c| c.is_ascii_digit()) && !s.starts_with('0')
}

/// `courierBaseUrlProblem(raw, domains)`.
pub(super) fn base_url_problem(raw: Option<&str>, domains: &[&str]) -> Option<String> {
    let v = js_trim(raw.unwrap_or(""));
    if v.is_empty() {
        return None;
    }
    let Ok(url) = reqwest::Url::parse(v) else { return Some("base URL is not a valid address".into()) };
    if url.scheme() != "https" {
        return Some("base URL must start with https://".into());
    }
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return Some("base URL must not carry a port or login".into());
    }
    let host = url.host_str().unwrap_or("").to_lowercase();
    let on = domains.iter().any(|d| host == *d || host.ends_with(&format!(".{d}")));
    (!on).then(|| format!("base URL must be on {}", domains.join(" or ")))
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors = Vec::new();
    if t("apiToken").is_empty() {
        errors.push("API token is required".to_string());
    }
    if t("clientName").is_empty() {
        errors.push("client name is required".into());
    }
    if t("pickupLocationName").is_empty() {
        errors.push("pickup location name is required".into());
    }
    if !valid_pincode(&t("originPincode")) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["delhivery.com"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let base = Some(t("baseUrl")).filter(|b| !b.is_empty()).unwrap_or_else(|| BASE_URL.to_string());
    Ok(Box::new(Delhivery {
        token: t("apiToken"),
        base: base.trim_end_matches('/').to_string(),
        client_name: t("clientName"),
        pickup_location: t("pickupLocationName"),
        mode: if s("expressMode") == Some("true") { "E" } else { "S" },
    }))
}

/// `courierTimeToIso`: a courier's local time (India) or a zoned one as `toISOString`; `Err`
/// for a zoned form JS's `Date.parse` may read and api-rs does not.
pub(super) fn courier_time_to_iso(raw: Option<&str>) -> CResult<Option<String>> {
    let s = js_trim(raw.unwrap_or(""));
    if s.is_empty() {
        return Ok(None);
    }
    static YMD: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static DMY: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    const TIME: &str = r"(?:[ T]([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?(?:\.[0-9]+)?)?";
    let ymd = YMD.get_or_init(|| regex::Regex::new(&format!(r"^([0-9]{{4}})[-/.]([0-9]{{1,2}})[-/.]([0-9]{{1,2}}){TIME}$")).expect("ymd"));
    let dmy = DMY.get_or_init(|| regex::Regex::new(&format!(r"^([0-9]{{1,2}})[-/.]([0-9]{{1,2}})[-/.]([0-9]{{4}}){TIME}$")).expect("dmy"));
    let g = |c: &regex::Captures, i: usize| c.get(i).map(|m| m.as_str().to_string());
    let parts = if let Some(c) = ymd.captures(s) {
        Some((c[1].to_string(), c[2].to_string(), c[3].to_string(), g(&c, 4), g(&c, 5), g(&c, 6)))
    } else {
        dmy.captures(s).map(|c| (c[3].to_string(), c[2].to_string(), c[1].to_string(), g(&c, 4), g(&c, 5), g(&c, 6)))
    };
    if let Some((y, m, d, h, mi, sec)) = parts {
        let n = |x: &str| x.parse::<u32>().unwrap_or(99);
        let (h, mi, sec) = (h.as_deref().map(n).unwrap_or(0), mi.as_deref().map(n).unwrap_or(0), sec.as_deref().map(n).unwrap_or(0));
        let Ok(y) = y.parse::<i32>() else { return Ok(None) };
        let Some(day) = NaiveDate::from_ymd_opt(y, n(&m), n(&d)) else { return Ok(None) };
        if h > 23 || mi > 59 || sec > 59 {
            return Ok(None);
        }
        let Some(local) = day.and_hms_opt(h, mi, sec) else { return Ok(None) };
        let utc = Utc.from_utc_datetime(&(local - chrono::Duration::minutes(330)));
        return Ok(Some(utc.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()));
    }
    static ZONED: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    if !ZONED.get_or_init(|| regex::Regex::new(r"(?i)(?:Z|[+-]\d{2}:?\d{2})$").expect("zoned")).is_match(s) {
        return Ok(None);
    }
    match chrono::DateTime::parse_from_rfc3339(s) {
        Ok(d) if s.as_bytes().get(10) == Some(&b'T') => Ok(Some(d.with_timezone(&Utc).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())),
        _ => Err(CourierErr::port(format!("courier time JS may read differently: {s}"))),
    }
}

/// `mapDelhiveryStatus`.
fn map_status(status_type: Option<&str>, status: Option<&str>) -> &'static str {
    let ty = status_type.unwrap_or("").to_uppercase();
    let text = status.unwrap_or("").to_lowercase();
    static LOST: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    if ty == "LT" || LOST.get_or_init(|| regex::Regex::new(r"\blost\b").expect("lost")).is_match(&text) {
        return "lost";
    }
    if ty == "DL" || text.contains("delivered") {
        return "delivered";
    }
    if ty == "RT" || text.starts_with("rto") || text.contains("returned") {
        return "rto";
    }
    if ty == "CN" || text.contains("cancel") {
        return "cancelled";
    }
    if text.contains("dispatched") || text.contains("out for delivery") {
        return "out_for_delivery";
    }
    if ty == "PP" || text.contains("manifested") || text == "not picked" {
        return "created";
    }
    if text.contains("picked") || text.contains("pickup") {
        return "picked_up";
    }
    "in_transit"
}

fn opt_str<'a>(v: &'a Value, k: &str) -> CResult<Option<&'a str>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(CourierErr::port(format!("delhivery: {k} not a string"))),
    }
}

/// `delhiveryTracking`.
fn tracking_of(waybill: &str, shipment: &Value) -> CResult<Value> {
    let mut events: Vec<(String, Value)> = Vec::new();
    if let Some(scans) = shipment.get("Scans") {
        let Value::Array(scans) = scans else { return Err(CourierErr::port("delhivery: Scans not a list")) };
        for s in scans {
            let Some(d) = s.get("ScanDetail").filter(|d| !d.is_null() && d.as_bool() != Some(false)) else { continue };
            if !d.is_object() {
                return Err(CourierErr::port("delhivery: ScanDetail not an object"));
            }
            let at = courier_time_to_iso(opt_str(d, "ScanDateTime")?)?.unwrap_or_else(|| "1970-01-01T00:00:00.000Z".to_string());
            let instructions = opt_str(d, "Instructions")?.filter(|x| !x.is_empty());
            let scan = opt_str(d, "Scan")?;
            let mut ev = Map::new();
            ev.insert("at".into(), json!(at));
            ev.insert("status".into(), json!(map_status(opt_str(d, "ScanType")?, scan)));
            ev.insert("description".into(), json!(instructions.or(scan.filter(|x| !x.is_empty())).unwrap_or("")));
            if let Some(l) = opt_str(d, "ScannedLocation")? {
                ev.insert("location".into(), json!(l));
            }
            events.push((at, Value::Object(ev)));
        }
    }
    events.sort_by(|a, b| a.0.cmp(&b.0));
    let st = shipment.get("Status").filter(|x| !x.is_null());
    let (sty, sst) = match st {
        Some(st) => (opt_str(st, "StatusType")?, opt_str(st, "Status")?),
        None => (None, None),
    };
    let mut out = Map::new();
    out.insert("waybill".into(), json!(waybill));
    out.insert("status".into(), json!(map_status(sty, sst)));
    out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.1).collect()));
    out.insert("trackingUrl".into(), json!(format!("https://www.delhivery.com/track/package/{}", enc(waybill))));
    if let Some(e) = opt_str(shipment, "ExpectedDeliveryDate")? {
        let head: String = String::from_utf16_lossy(&e.encode_utf16().take(10).collect::<Vec<u16>>());
        out.insert("expectedDate".into(), json!(head));
    }
    Ok(Value::Object(out))
}

impl Delhivery {
    fn req(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        request(method, &format!("{}{path}", self.base)).header("Authorization", format!("Token {}", self.token)).header("Accept", "application/json")
    }

    async fn get_json(&self, path: &str) -> CResult<Value> {
        let r = courier_fetch(ID, self.req(Method::GET, path), TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    async fn post_json(&self, path: &str, body: &Value) -> CResult<Value> {
        let b = self.req(Method::POST, path).header("Content-Type", "application/json").body(serde_json::to_string(body).unwrap_or_default());
        let r = courier_fetch(ID, b, TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    async fn track_many_inner(&self, waybills: &[String]) -> CResult<Vec<(String, Option<Value>)>> {
        let mut unique: Vec<String> = Vec::new();
        for w in waybills {
            if !js_trim(w).is_empty() && !unique.contains(w) {
                unique.push(w.clone());
            }
        }
        let mut out: Vec<(String, Option<Value>)> = unique.iter().map(|w| (w.clone(), None)).collect();
        for batch in unique.chunks(TRACK_BATCH) {
            let q: Vec<String> = batch.iter().map(|w| enc(w)).collect();
            let data = self.get_json(&format!("/api/v1/packages/json/?waybill={}", q.join(","))).await?;
            let items = match data.get("ShipmentData") {
                None | Some(Value::Null) => continue,
                Some(Value::Array(a)) => a.clone(),
                Some(_) => return Err(CourierErr::port("delhivery: ShipmentData not a list")),
            };
            for item in &items {
                let Some(shipment) = item.get("Shipment").filter(|s| s.is_object()) else {
                    if item.get("Shipment").is_some_and(|s| !s.is_null()) {
                        return Err(CourierErr::port("delhivery: Shipment not an object"));
                    }
                    continue;
                };
                let awb = match shipment.get("AWB") {
                    Some(Value::String(a)) => Some(a.clone()),
                    None | Some(Value::Null) => (batch.len() == 1).then(|| batch[0].clone()),
                    Some(_) => None,
                };
                let Some(awb) = awb.filter(|a| !a.is_empty()) else { continue };
                let Some(slot) = out.iter_mut().find(|(w, _)| *w == awb) else { continue };
                slot.1 = Some(tracking_of(&awb, shipment)?);
            }
        }
        Ok(out)
    }
}

impl Courier for Delhivery {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        "Delhivery"
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "trackBatchSize" => Some(json!(TRACK_BATCH)),
            "defaultServiceId" => Some(json!(self.mode)),
            "defaultPickupLocationName" => Some(json!(self.pickup_location)),
            "services" => Some(json!([{ "serviceId": "S", "serviceLabel": "Surface" }, { "serviceId": "E", "serviceLabel": "Express" }])),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(
            method,
            "quoteRate" | "quoteOptions" | "openConnections" | "trackMany" | "getLabel" | "schedulePickup" | "ndrAction" | "createReturnPickup" | "parseWebhook"
        )
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.serviceability_inner(q))
    }
    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let Some(o) = self.quote_mode(q, self.mode).await? else { return Ok(None) };
            let mut quote = Map::new();
            for k in ["pricePaise", "minTransitDays", "maxTransitDays"] {
                quote.insert(k.to_string(), o.get(k).cloned().unwrap_or(Value::Null));
            }
            Ok(Some(Value::Object(quote)))
        })
    }
    /// `Promise.allSettled` over Surface and Express: both refused throws Surface's error; a
    /// branch api-rs does not have on either side hands the whole call back.
    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(async move {
            let (s, e) = tokio::join!(self.quote_mode(q, MODES[0].0), self.quote_mode(q, MODES[1].0));
            for r in [&s, &e] {
                if let Err(CourierErr::Port(why)) = r {
                    return Err(CourierErr::Port(why.clone()));
                }
            }
            match (s, e) {
                (Err(first), Err(_)) => Err(first),
                (s, e) => Ok([s, e].into_iter().filter_map(|r| r.ok().flatten()).collect()),
            }
        })
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create_shipment_inner(input))
    }
    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create_return_inner(input))
    }
    fn get_label<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, Vec<u8>> {
        Box::pin(self.label_inner(waybill))
    }
    fn schedule_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.pickup_inner(input))
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(self.verify_inner())
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            let all = self.track_many_inner(&[waybill.to_string()]).await?;
            all.into_iter()
                .find(|(w, _)| w == waybill)
                .and_then(|(_, t)| t)
                .ok_or_else(|| CourierErr::courier(Kind::BadResponse, ID, "Delhivery has no record of this waybill."))
        })
    }
    fn track_many<'a>(&'a self, waybills: &'a [String]) -> Fut<'a, Vec<(String, Option<Value>)>> {
        Box::pin(self.track_many_inner(waybills))
    }
    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move {
            let result = self.post_json("/api/p/edit", &json!({ "waybill": waybill, "cancellation": "true" })).await?;
            let st = result.get("status");
            if st == Some(&Value::Bool(false)) || st == Some(&json!("false")) {
                let pick = |k: &str| result.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
                if result.get("remark").is_some_and(|v| !v.is_string() && !v.is_null()) || result.get("error").is_some_and(|v| !v.is_string() && !v.is_null()) {
                    return Err(CourierErr::port("delhivery cancel: remark/error not a string"));
                }
                let why = pick("remark").or_else(|| pick("error")).unwrap_or_else(|| "no reason given".into());
                return Err(CourierErr::courier(Kind::Rejected, ID, format!("Delhivery did not cancel {waybill}: {why}")));
            }
            Ok(())
        })
    }
    fn ndr_action<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let s = |k: &str| input.get(k).and_then(Value::as_str).filter(|x| !x.is_empty());
            let action = s("action").unwrap_or("");
            if action == "rto" {
                return Err(CourierErr::courier(Kind::Rejected, ID, "Delhivery takes a return through Return to sender, not as a failed-delivery action."));
            }
            let act = if action == "change_address" { "EDIT_DETAILS" } else { "RE-ATTEMPT" };
            let mut data = Map::new();
            if action == "change_address" {
                if let Some(v) = s("name") {
                    data.insert("name".into(), json!(v));
                }
                if let Some(v) = s("phone") {
                    data.insert("phone".into(), json!(v));
                }
                if let Some(v) = s("address") {
                    data.insert("add".into(), json!(v));
                }
            }
            if let Some(v) = s("deferredDate") {
                data.insert("deferred_date".into(), json!(v));
            }
            if let Some(v) = s("comment") {
                data.insert("comment".into(), json!(v));
            }
            let waybill = input.get("waybill").cloned().unwrap_or(Value::Null);
            let result = self.post_json("/api/p/update", &json!({ "data": [{ "waybill": waybill, "act": act, "action_data": Value::Object(data) }] })).await?;
            if result.get("success") == Some(&Value::Bool(false)) {
                let why = match result.get("error") {
                    Some(Value::String(e)) if !e.is_empty() => e.clone(),
                    None | Some(Value::Null) | Some(Value::String(_)) => "Delhivery rejected the NDR action.".into(),
                    Some(_) => return Err(CourierErr::port("delhivery ndr: error not a string")),
                };
                return Err(CourierErr::courier(Kind::Rejected, ID, why));
            }
            let mut out = Map::new();
            out.insert("accepted".into(), json!(true));
            let pref = match (result.get("upl"), result.get("UploadWbns")) {
                (Some(v), _) if !v.is_null() => Some(v.clone()),
                (_, Some(v)) if !v.is_null() => Some(v.clone()),
                _ => None,
            };
            if let Some(p) = pref {
                out.insert("providerRef".into(), p);
            }
            Ok(Value::Object(out))
        })
    }
}

// ---- JavaScript semantics the TS adapter leans on -----------------------------------------------

/// `Number.MAX_SAFE_INTEGER`: integers above it print differently in JS (`2 ** 60` is
/// `1152921504606847000`), so they hand back.
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

fn port(why: impl std::fmt::Display) -> CourierErr {
    CourierErr::port(format!("delhivery: {why}"))
}

fn re(cell: &'static OnceLock<regex::Regex>, pattern: &str) -> &'static regex::Regex {
    cell.get_or_init(|| regex::Regex::new(pattern).expect("delhivery regex"))
}

/// JavaScript truthiness of a JSON value (`undefined` = None).
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `Math.round`: halves go up (towards +∞).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `String(n)` for a number: integers up to `MAX_SAFE`, and fractions whose shortest form has
/// no exponent (serde prints those digits the same way); anything else hands back.
fn js_num_str(f: f64) -> CResult<String> {
    if !f.is_finite() {
        return Err(port(format!("number {f} prints differently in JS")));
    }
    if f.fract() == 0.0 {
        if f.abs() <= MAX_SAFE {
            return Ok(format!("{}", f as i64));
        }
        return Err(port("integer beyond MAX_SAFE_INTEGER"));
    }
    let s = serde_json::Number::from_f64(f).map(|n| n.to_string()).unwrap_or_default();
    if s.is_empty() || s.contains(['e', 'E']) || f.abs() < 1e-4 {
        return Err(port(format!("number {f} prints differently in JS")));
    }
    Ok(s)
}

/// A JSON number as `JSON.stringify` prints it: integer-valued ones as integers (serde would
/// print `400.0`), plain fractions as they are.
fn js_number_value(n: &serde_json::Number) -> CResult<Value> {
    let f = n.as_f64().ok_or_else(|| port("number not readable"))?;
    if f.fract() == 0.0 {
        if f.abs() <= MAX_SAFE {
            return Ok(json!(f as i64));
        }
        return Err(port("integer beyond MAX_SAFE_INTEGER"));
    }
    js_num_str(f)?;
    Ok(Value::Number(n.clone()))
}

/// A value copied into a payload as TS copies it (`name: input.to.name`): scalars only.
fn js_value(v: &Value) -> CResult<Value> {
    match v {
        Value::Number(n) => js_number_value(n),
        Value::String(_) | Value::Null | Value::Bool(_) => Ok(v.clone()),
        _ => Err(port("payload field is a list or an object")),
    }
}

/// `key: value` in a TS object literal: `JSON.stringify` drops it when the value is undefined.
fn put(m: &mut Map<String, Value>, key: &str, v: Option<&Value>) -> CResult<()> {
    if let Some(v) = v {
        m.insert(key.to_string(), js_value(v)?);
    }
    Ok(())
}

/// `String(x)` / `${x}` for the values a booking carries (text, numbers, booleans).
fn js_string(v: Option<&Value>, what: &str) -> CResult<String> {
    match v {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(Value::Number(n)) => js_num_str(n.as_f64().ok_or_else(|| port(format!("{what} not readable")))?),
        Some(Value::Bool(b)) => Ok(b.to_string()),
        _ => Err(port(format!("{what} is not text or a number"))),
    }
}

/// An integer-valued number (paise, quantities) up to `MAX_SAFE`.
fn js_int(v: Option<&Value>, what: &str) -> CResult<i64> {
    match v.and_then(Value::as_f64) {
        Some(f) if f.fract() == 0.0 && f.abs() <= MAX_SAFE => Ok(f as i64),
        _ => Err(port(format!("{what} is not a whole number"))),
    }
}

/// `(paise / 100).toFixed(2)` for whole paise (exact below 1e13; larger hands back).
fn rupees(v: Option<&Value>, what: &str) -> CResult<String> {
    let p = js_int(v, what)?;
    if p.unsigned_abs() >= 10_000_000_000_000 {
        return Err(port(format!("{what} too large for toFixed parity")));
    }
    let sign = if p < 0 { "-" } else { "" };
    Ok(format!("{sign}{}.{:02}", p.unsigned_abs() / 100, p.unsigned_abs() % 100))
}

/// `Number(v)` for what a courier answer holds; a list or an object hands back.
fn js_number(v: Option<&Value>) -> CResult<f64> {
    match v {
        None => Ok(f64::NAN),
        Some(Value::Null) => Ok(0.0),
        Some(Value::Bool(b)) => Ok(if *b { 1.0 } else { 0.0 }),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if t.is_empty() {
                return Ok(0.0);
            }
            static DEC: OnceLock<regex::Regex> = OnceLock::new();
            if re(&DEC, r"^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$").is_match(t) {
                return Ok(t.parse::<f64>().unwrap_or(f64::NAN));
            }
            match t {
                "Infinity" | "+Infinity" => Ok(f64::INFINITY),
                "-Infinity" => Ok(f64::NEG_INFINITY),
                _ if t.len() > 1 && t.starts_with('0') && matches!(t.as_bytes()[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B') => {
                    Err(port("hex/octal/binary number text"))
                }
                _ => Ok(f64::NAN),
            }
        }
        Some(_) => Err(port("number field is a list or an object")),
    }
}

/// `.slice(0, n)` counting UTF-16 units; a cut through a surrogate pair hands back (JS keeps
/// half a character, Rust strings cannot).
fn slice16(s: &str, n: usize) -> CResult<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    String::from_utf16(&units[..n]).map_err(|_| port("slice cuts a character in half"))
}

/// `URLSearchParams` value encoding (space as `+`).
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

/// `Response.text()`: UTF-8 with a leading BOM dropped, bad bytes replaced.
fn utf8_text(bytes: &[u8]) -> String {
    let b = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF][..]).unwrap_or(bytes);
    String::from_utf8_lossy(b).into_owned()
}

/// `Object.entries` order: integer-like keys first, ascending, then the rest as written.
fn js_entries(m: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let index = |k: &str| -> Option<u64> {
        let canonical = k == "0" || (!k.is_empty() && k.len() <= 10 && !k.starts_with('0') && k.bytes().all(|b| b.is_ascii_digit()));
        if canonical {
            k.parse::<u64>().ok().filter(|n| *n < 4_294_967_295)
        } else {
            None
        }
    };
    let mut ints: Vec<(u64, &String, &Value)> = Vec::new();
    let mut rest: Vec<(&String, &Value)> = Vec::new();
    for (k, v) in m {
        match index(k) {
            Some(n) => ints.push((n, k, v)),
            None => rest.push((k, v)),
        }
    }
    ints.sort_by_key(|x| x.0);
    ints.into_iter().map(|(_, k, v)| (k, v)).chain(rest).collect()
}

fn need_str<'a>(v: &'a Value, key: &str) -> CResult<&'a str> {
    v.get(key).and_then(Value::as_str).ok_or_else(|| port(format!("{key} is not text")))
}

/// `a || fallback` where `a` should be text.
fn or_text(v: Option<&Value>, fallback: &str) -> CResult<String> {
    if !truthy(v) {
        return Ok(fallback.to_string());
    }
    match v {
        Some(Value::String(s)) => Ok(s.clone()),
        _ => Err(port("expected text")),
    }
}

/// After a booking or pickup request went out, never hand back (TS would send it again): an
/// answer shape api-rs does not read becomes a plain error.
fn after_send(e: CourierErr) -> CourierErr {
    match e {
        CourierErr::Port(why) => CourierErr::Plain(format!("Delhivery answered in a shape api-rs does not read ({why}).")),
        other => other,
    }
}

// ---- Serviceability and rates (rates.ts) --------------------------------------------------------

/// `isYes`.
fn is_yes(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::String(s)) if js_trim(s).to_uppercase() == "Y")
}

/// `data.delivery_codes?.[0]?.postal_code`, when truthy.
fn postal_entry(data: &Value) -> CResult<Option<&Map<String, Value>>> {
    let codes = match data {
        Value::Null => return Err(port("pin-codes answer is null")),
        Value::Object(m) => m.get("delivery_codes"),
        _ => None,
    };
    let first = match codes {
        None | Some(Value::Null) | Some(Value::Bool(_)) | Some(Value::Number(_)) | Some(Value::String(_)) => None,
        Some(Value::Array(a)) => a.first(),
        Some(Value::Object(_)) => return Err(port("delivery_codes is an object")),
    };
    let entry = match first {
        Some(Value::Object(m)) => m.get("postal_code"),
        _ => None,
    };
    if !truthy(entry) {
        return Ok(None);
    }
    match entry {
        Some(Value::Object(m)) => Ok(Some(m)),
        _ => Err(port("postal_code is not an object")),
    }
}

/// `delhiveryEmbargoed`.
fn embargoed(entry: &Map<String, Value>) -> CResult<bool> {
    static EMBARGO: OnceLock<regex::Regex> = OnceLock::new();
    if let Some(Value::String(r)) = entry.get("remarks") {
        if re(&EMBARGO, "(?i-u)embargo").is_match(r) {
            return Ok(true);
        }
    }
    let centres: &[Value] = match entry.get("center") {
        Some(Value::Array(a)) => a,
        _ => &[],
    };
    if centres.is_empty() {
        return Ok(false);
    }
    let text = |c: &Value, k: &str| -> Option<String> {
        match c.get(k) {
            Some(Value::String(s)) => Some(js_trim(s).to_string()),
            _ => None,
        }
    };
    let mut open = Vec::new();
    for c in centres {
        if c.is_null() {
            return Err(port("a delivery centre is null"));
        }
        if !text(c, "e").is_some_and(|e| !e.is_empty()) {
            open.push(c);
        }
    }
    let current: Vec<&Value> = if open.is_empty() { centres.last().into_iter().collect() } else { open };
    Ok(current.iter().any(|c| text(*c, "cn").is_some_and(|cn| cn.to_uppercase() == "NSZ") || !text(*c, "code").is_some_and(|code| !code.is_empty())))
}

const MODES: [(&str, &str); 2] = [("S", "Surface"), ("E", "Express")];

/// `toPaise`.
fn to_paise(v: Option<&Value>) -> CResult<i64> {
    let n = js_number(v)?;
    if !(n.is_finite() && n > 0.0) {
        return Ok(0);
    }
    let r = js_round(n * 100.0);
    if r > MAX_SAFE {
        return Err(port("price beyond MAX_SAFE_INTEGER"));
    }
    Ok(r as i64)
}

/// `delhiveryCharges`.
fn delhivery_charges(row: &Map<String, Value>) -> CResult<Vec<Value>> {
    fn kind_of(k: &str) -> &'static str {
        match k {
            "charge_DL" => "freight",
            "charge_COD" => "cod",
            "charge_FSC" => "fuel",
            "charge_RTO" => "rto",
            "charge_INS" => "insurance",
            _ => "other",
        }
    }
    fn add(by_kind: &mut Vec<(&'static str, i64)>, kind: &'static str, paise: i64) {
        match by_kind.iter_mut().find(|x| x.0 == kind) {
            Some(slot) => slot.1 += paise,
            None => by_kind.push((kind, paise)),
        }
    }
    let mut by_kind: Vec<(&'static str, i64)> = Vec::new();
    for (key, value) in row {
        if !key.starts_with("charge_") {
            continue;
        }
        let paise = to_paise(Some(value))?;
        if paise == 0 {
            continue;
        }
        add(&mut by_kind, kind_of(key), paise);
    }
    let tax_data = row.get("tax_data");
    let tax = if truthy(tax_data) {
        match tax_data {
            Some(Value::Object(m)) => m.values().map(|v| to_paise(Some(v))).sum::<CResult<i64>>()?,
            Some(Value::Array(a)) => a.iter().map(|v| to_paise(Some(v))).sum::<CResult<i64>>()?,
            Some(Value::String(_)) => return Err(port("tax_data is text")),
            _ => 0,
        }
    } else {
        to_paise(row.get("total_amount"))? - to_paise(row.get("gross_amount"))?
    };
    if tax > 0 && !by_kind.is_empty() {
        add(&mut by_kind, "gst", tax);
    }
    let order = ["freight", "fuel", "cod", "insurance", "rto", "other", "gst"];
    Ok(order
        .iter()
        .filter_map(|k| by_kind.iter().find(|x| x.0 == *k).filter(|x| x.1 != 0).map(|x| json!({ "kind": k, "pricePaise": x.1 })))
        .collect())
}

// ---- Booking answers (booking.ts) ---------------------------------------------------------------

/// The create answer as an object (`null` hands back; any other non-object reads as `{}`).
fn as_obj(result: &Value) -> CResult<Option<&Map<String, Value>>> {
    match result {
        Value::Null => Err(port("create answer is null")),
        Value::Object(m) => Ok(Some(m)),
        _ => Ok(None),
    }
}

fn packages_of(r: Option<&Map<String, Value>>) -> &[Value] {
    match r.and_then(|m| m.get("packages")) {
        Some(Value::Array(a)) => a,
        _ => &[],
    }
}

/// `delhiveryBookedWaybill`.
fn booked_waybill(result: &Value) -> CResult<Option<String>> {
    let r = as_obj(result)?;
    let packages = packages_of(r);
    let own = match packages.first() {
        Some(Value::Object(p)) => p.get("waybill"),
        _ => None,
    };
    if r.and_then(|m| m.get("success")) == Some(&Value::Bool(false)) {
        return Ok(None);
    }
    let Some(Value::String(own)) = own else { return Ok(None) };
    for p in packages {
        let p = match p {
            Value::Null => return Err(port("a package is null")),
            Value::Object(p) => p,
            _ => return Ok(None),
        };
        let ok_status = matches!(p.get("status"), Some(Value::String(s)) if js_trim(s).to_lowercase() == "success");
        let ok_waybill = matches!(p.get("waybill"), Some(Value::String(w)) if !js_trim(w).is_empty());
        if !(ok_status && ok_waybill) {
            return Ok(None);
        }
    }
    Ok(Some(js_trim(own).to_string()))
}

/// `delhiveryRefusal`.
fn refusal_words(result: &Value) -> CResult<String> {
    let r = as_obj(result)?;
    let packages = packages_of(r);
    let mut words: Vec<Option<Value>> = Vec::new();
    for p in packages {
        let p = match p {
            Value::Null => return Err(port("a package is null")),
            Value::Object(p) => p,
            _ => continue,
        };
        words.push(p.get("error").cloned());
        match p.get("remarks") {
            Some(Value::Array(a)) => words.extend(a.iter().cloned().map(Some)),
            other => words.push(other.cloned()),
        }
        let status = p.get("status");
        if truthy(status) {
            let Some(Value::String(st)) = status else { return Err(port("package status is not text")) };
            if js_trim(st).to_lowercase() != "success" && !truthy(p.get("error")) && !truthy(p.get("remarks")) {
                words.push(Some(Value::String(format!("status {st}"))));
            }
        }
    }
    words.push(r.and_then(|m| m.get("rmk")).cloned());
    words.push(r.and_then(|m| m.get("error")).cloned());
    let mut seen: Vec<String> = Vec::new();
    for w in words.into_iter().flatten() {
        if let Value::String(s) = w {
            let t = js_trim(&s).to_string();
            if !t.is_empty() && !seen.contains(&t) {
                seen.push(t);
            }
        }
    }
    if !seen.is_empty() {
        return Ok(seen.join(" | "));
    }
    Ok(if packages.is_empty() { "no package in the answer" } else { "no waybill in the answer" }.to_string())
}

/// `NO_WAREHOUSE`.
/// `lowWallet` + `walletRefusal` (shipping-delhivery label-pickup.ts): Delhivery's public pickup
/// API refuses a prepaid wallet under its minimum ("prepaid: Client wallet balance is 81.32 which
/// is less than 500.0"); Delhivery One books the same pickup anyway (checked 30 Dec 2026).
fn wallet_refusal(said: &str) -> Option<String> {
    static WALLET: OnceLock<regex::Regex> = OnceLock::new();
    let caps = re(&WALLET, r"(?i-u)wallet balance is\s*(-?[0-9.]+)\s*which is less than\s*([0-9.]+)").captures(said)?;
    let rupees = |v: &str| v.parse::<f64>().map(|n| format!("₹{n}")).unwrap_or_else(|_| format!("₹{v}"));
    Some(format!(
        "Delhivery wallet has {}, under the {} Delhivery needs before it takes a pickup request from Koomerce. Top up the wallet and request again, or book this pickup in Delhivery One (Orders → Ready to ship → Add to pickup), which does not check the wallet.",
        rupees(&caps[1]),
        rupees(&caps[2])
    ))
}

fn no_warehouse(s: &str) -> bool {
    static NW: OnceLock<regex::Regex> = OnceLock::new();
    re(&NW, "(?i-u)ClientWarehouse matching query does not exist").is_match(s)
}

fn address_obj<'v>(input: &'v Value, key: &str) -> CResult<&'v Map<String, Value>> {
    match input.get(key) {
        Some(Value::Object(m)) => Ok(m),
        _ => Err(port(format!("{key} is not an address"))),
    }
}

/// `[a.line1, a.line2].filter(Boolean).join(', ')`.
fn address_line(a: &Map<String, Value>) -> CResult<String> {
    let mut parts = Vec::new();
    for k in ["line1", "line2"] {
        let v = a.get(k);
        if !truthy(v) {
            continue;
        }
        match v {
            Some(Value::String(s)) => parts.push(s.clone()),
            _ => return Err(port(format!("{k} is not text"))),
        }
    }
    Ok(parts.join(", "))
}

/// The lines' total quantity and `products_desc` (`title xN`, joined, first 250 units).
fn lines_of(input: &Value) -> CResult<(i64, String)> {
    let Some(Value::Array(lines)) = input.get("lines") else { return Err(port("lines is not a list")) };
    let mut total: i64 = 0;
    let mut desc = Vec::new();
    for l in lines {
        let Value::Object(l) = l else { return Err(port("a line is not an object")) };
        if !matches!(l.get("quantity"), Some(Value::Number(_))) {
            return Err(port("line quantity is not a number"));
        }
        let q = js_int(l.get("quantity"), "line quantity")?;
        total += q;
        if (total as f64).abs() > MAX_SAFE {
            return Err(port("quantity beyond MAX_SAFE_INTEGER"));
        }
        desc.push(format!("{} x{q}", js_string(l.get("title"), "line title")?));
    }
    Ok((total, slice16(&desc.join(", "), 250)?))
}

/// The consignee or return fields from one address, with `prefix` (`""` or `"return_"`).
fn address_fields(s: &mut Map<String, Value>, prefix: &str, a: &Map<String, Value>) -> CResult<()> {
    put(s, &format!("{prefix}name"), a.get("name"))?;
    s.insert(format!("{prefix}add"), json!(address_line(a)?));
    put(s, &format!("{prefix}pin"), a.get("pincode"))?;
    put(s, &format!("{prefix}city"), a.get("city"))?;
    put(s, &format!("{prefix}state"), a.get("state"))?;
    s.insert(format!("{prefix}country"), json!(or_text(a.get("country"), "IN")?));
    put(s, &format!("{prefix}phone"), a.get("phone"))?;
    Ok(())
}

// ---- Label and pickup answers (label-pickup.ts) ---------------------------------------------------

/// `wordsOf`.
fn words_of(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => js_trim(s).to_string(),
        Some(Value::Array(a)) => a.iter().map(|x| words_of(Some(x))).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" "),
        Some(Value::Object(m)) => {
            for k in ["message", "detail", "error"] {
                let w = words_of(m.get(k));
                if !w.is_empty() {
                    return w;
                }
            }
            String::new()
        }
        _ => String::new(),
    }
}

/// `isPdf`.
fn is_pdf(b: &[u8]) -> bool {
    b.len() >= 4 && &b[..4] == b"%PDF"
}

/// The packing slip's `packages`, when present (`?.find` on anything but a list throws).
fn slip_packages(slip: &Value) -> CResult<Option<&Vec<Value>>> {
    match slip {
        Value::Null => Err(port("packing slip is null")),
        Value::Object(m) => match m.get("packages") {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => Ok(Some(a)),
            Some(_) => Err(port("packages is not a list")),
        },
        _ => Ok(None),
    }
}

/// `packages.find(pred) ?? packages[0]`; `pred` sees `None` for a non-object package (whose
/// fields read as undefined); a `null` one it reaches throws in TS.
fn find_package<'v>(packages: Option<&'v Vec<Value>>, pred: impl Fn(Option<&Map<String, Value>>) -> bool) -> CResult<Option<&'v Value>> {
    let Some(packages) = packages else { return Ok(None) };
    for p in packages {
        let m = match p {
            Value::Null => return Err(port("a package is null")),
            Value::Object(m) => Some(m),
            _ => None,
        };
        if pred(m) {
            return Ok(Some(p));
        }
    }
    Ok(packages.first())
}

/// `packingSlipRefusal`.
fn packing_slip_refusal(slip: &Value, waybill: &str) -> CResult<String> {
    let packages = slip_packages(slip)?;
    let pkg = find_package(packages, |p| matches!(p.and_then(|m| m.get("wbn")), Some(Value::String(w)) if w == waybill))?;
    let mut fields: Vec<Option<&Value>> = ["rmk", "error", "message", "detail", "remarks"].iter().map(|k| slip.get(*k)).collect();
    if truthy(pkg) {
        fields.push(pkg.and_then(|p| p.get("error")));
        fields.push(pkg.and_then(|p| p.get("remarks")));
    }
    let mut seen: Vec<String> = Vec::new();
    for w in fields.into_iter().map(words_of) {
        if !w.is_empty() && !seen.contains(&w) {
            seen.push(w);
        }
    }
    slice16(&seen.join(" | "), 200)
}

/// A courier answer read whole, bytes and content type (the label can be a PDF stream).
struct Raw {
    content_type: String,
    body: Vec<u8>,
}

/// `courierFetch` for a body that may be binary. Matches `courier_fetch` for timeouts,
/// transport failures, 401/403, 429 and 5xx; a 4xx refusal (whose reason `courierFetch` reads
/// from the body) or a redirect hands back. Only used for the label, a read.
async fn fetch_raw(req: reqwest::RequestBuilder) -> CResult<Raw> {
    let sent = req.timeout(std::time::Duration::from_millis(TIMEOUT_MS)).send().await;
    let res = match sent {
        Ok(r) => r,
        Err(e) if e.is_timeout() => return Err(CourierErr::courier(Kind::Timeout, ID, format!("{ID} did not answer within {TIMEOUT_MS}ms."))),
        Err(_) => return Err(CourierErr::courier(Kind::Unavailable, ID, format!("Could not reach {ID}."))),
    };
    let status = res.status().as_u16();
    let fail = |kind: Kind, message: String| CourierErr::Courier { kind, provider: ID.to_string(), message, status: Some(status), detail: None, reason: None };
    if status == 401 || status == 403 {
        return Err(fail(Kind::Auth, format!("{ID} rejected the credentials.")));
    }
    if status == 429 {
        return Err(fail(Kind::RateLimited, format!("{ID} is rate limiting us.")));
    }
    if !(200..300).contains(&status) {
        if status >= 500 {
            return Err(fail(Kind::Unavailable, format!("{ID} returned HTTP {status}.")));
        }
        return Err(port(format!("label answer HTTP {status}: courierFetch reads the refusal")));
    }
    let content_type = res.headers().get_all(reqwest::header::CONTENT_TYPE).iter().map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned()).collect::<Vec<_>>().join(", ");
    let body = res.bytes().await.map_err(|_| port("label body could not be read"))?.to_vec();
    Ok(Raw { content_type, body })
}

/// Pickup answer fields that are never a refusal's words (`ANSWER_FIELDS`).
const ANSWER_FIELDS: &[&str] = &["pickup_id", "pr_exist", "success", "status", "code"];

/// `delhiverySaid`.
fn delhivery_said(body: &Map<String, Value>, text: &str) -> CResult<String> {
    for k in ["error", "detail", "message"] {
        let w = words_of(body.get(k));
        if !w.is_empty() {
            return Ok(w);
        }
    }
    for (field, value) in js_entries(body) {
        if ANSWER_FIELDS.contains(&field.as_str()) {
            continue;
        }
        let w = words_of(Some(value));
        if !w.is_empty() {
            return Ok(format!("{field}: {w}"));
        }
    }
    slice16(js_trim(text), 200)
}

impl Delhivery {
    fn fail(&self, kind: Kind, message: String, status: Option<u16>, detail: Option<Value>, reason: Option<String>) -> CourierErr {
        CourierErr::Courier { kind, provider: ID.to_string(), message, status, detail, reason }
    }

    async fn post_form(&self, path: &str, body: String) -> CResult<Value> {
        let b = self.req(Method::POST, path).header("Content-Type", "application/x-www-form-urlencoded").body(body);
        let r = courier_fetch(ID, b, TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    /// `delhiveryTransitDays`: never a courier error (any failure is null), like TS.
    async fn transit_days(&self, origin: &str, destination: &str, mode: &str) -> CResult<Option<i64>> {
        let q = format!("origin_pin={}&destination_pin={}&mot={}&pdt=B2C", form_enc(origin), form_enc(destination), form_enc(mode));
        let sent = self.req(Method::GET, &format!("/api/dc/expected_tat?{q}")).timeout(std::time::Duration::from_millis(TIMEOUT_MS)).send().await;
        let Ok(res) = sent else { return Ok(None) };
        if !res.status().is_success() {
            return Ok(None);
        }
        let Ok(bytes) = res.bytes().await else { return Ok(None) };
        let Ok(body) = serde_json::from_str::<Value>(&utf8_text(&bytes)) else { return Ok(None) };
        let Some(Value::Number(n)) = body.get("data").and_then(|d| d.get("tat")) else { return Ok(None) };
        let Some(tat) = n.as_f64().filter(|t| t.is_finite() && *t >= 1.0) else { return Ok(None) };
        let days = tat.ceil();
        if days > MAX_SAFE {
            return Err(port("transit days beyond MAX_SAFE_INTEGER"));
        }
        Ok(Some(days as i64))
    }

    /// `quoteDelhiveryMode`.
    async fn quote_mode(&self, query: &Value, mode: &'static str) -> CResult<Option<Value>> {
        let origin = need_str(query, "originPincode")?;
        let destination = need_str(query, "destinationPincode")?;
        let cod = query.get("paymentMode").and_then(Value::as_str) == Some("cod");
        let Some(w) = query.get("weightGrams").and_then(Value::as_f64) else { return Err(port("weightGrams is not a number")) };
        let cgm = js_round(w).max(1.0);
        if !(cgm.is_finite() && cgm <= MAX_SAFE) {
            return Err(port("weightGrams too large"));
        }
        let cod_amount = if cod { rupees(query.get("declaredValuePaise"), "declaredValuePaise")? } else { "0".to_string() };
        let q = format!(
            "md={mode}&ss=Delivered&o_pin={}&d_pin={}&cgm={}&pt={}&cod={}",
            form_enc(origin),
            form_enc(destination),
            cgm as i64,
            if cod { "COD" } else { "Pre-paid" },
            form_enc(&cod_amount)
        );
        let charges = async {
            let r = courier_fetch(ID, self.req(Method::GET, &format!("/api/kinko/v1/invoice/charges/.json?{q}")), TIMEOUT_MS).await?;
            courier_json(ID, &r.text)
        };
        let (data, days) = tokio::join!(charges, self.transit_days(origin, destination, mode));
        let data = data?;
        let days = days?;
        let row = match &data {
            Value::Array(a) => a.first(),
            other => Some(other),
        };
        let Some(Value::Object(row)) = row else { return Ok(None) };
        let price = to_paise(row.get("total_amount"))?;
        if price == 0 {
            return Ok(None);
        }
        let weight = js_number(row.get("charged_weight"))?;
        let chargeable = if weight.is_finite() && weight > 0.0 {
            let r = js_round(weight);
            if r > MAX_SAFE {
                return Err(port("charged_weight beyond MAX_SAFE_INTEGER"));
            }
            json!(r as i64)
        } else {
            Value::Null
        };
        let label = MODES.iter().find(|m| m.0 == mode).map(|m| m.1).unwrap_or(mode);
        Ok(Some(json!({
            "serviceId": mode,
            "serviceLabel": label,
            "carrier": null,
            "pricePaise": price,
            "minTransitDays": days,
            "maxTransitDays": days,
            "codAvailable": null,
            "charges": delhivery_charges(row)?,
            "chargeableWeightGrams": chargeable,
        })))
    }

    /// `reserveWaybill`.
    async fn reserve_waybill(&self) -> CResult<String> {
        let data = self.get_json("/waybill/api/bulk/json/?count=1").await?;
        let empty = Value::String(String::new());
        let pick = match &data {
            Value::String(_) => &data,
            Value::Object(m) => match (m.get("waybill"), m.get("response")) {
                (Some(w), _) if !w.is_null() => w,
                (_, Some(r)) if !r.is_null() => r,
                _ => &empty,
            },
            _ => &empty,
        };
        match pick {
            Value::String(s) if !s.is_empty() => Ok(s.clone()),
            v if !truthy(Some(v)) => Err(CourierErr::courier(Kind::BadResponse, ID, "Delhivery returned no waybill.")),
            _ => Err(port("waybill answer is not text")),
        }
    }

    /// `delhiveryShipmentPayload`.
    fn shipment_payload(&self, input: &Value, waybill: &str) -> CResult<Value> {
        let to = address_obj(input, "to")?;
        let from = address_obj(input, "from")?;
        let cod = input.get("paymentMode").and_then(Value::as_str) == Some("cod");
        let (quantity, desc) = lines_of(input)?;
        let place = or_text(input.get("pickupLocationName"), &self.pickup_location)?;
        let value = rupees(input.get("valuePaise"), "valuePaise")?;
        let mut s = Map::new();
        address_fields(&mut s, "", to)?;
        s.insert("order".into(), json!(js_string(input.get("orderNumber"), "orderNumber")?));
        s.insert("payment_mode".into(), json!(if cod { "COD" } else { "Prepaid" }));
        match input.get("serviceId").and_then(Value::as_str) {
            Some("E") => {
                s.insert("shipping_mode".into(), json!("Express"));
            }
            Some("S") => {
                s.insert("shipping_mode".into(), json!("Surface"));
            }
            _ => {}
        }
        let cod_amount = if cod { rupees(input.get("codAmountPaise"), "codAmountPaise")? } else { "0".to_string() };
        s.insert("cod_amount".into(), json!(cod_amount));
        put(&mut s, "weight", input.get("weightGrams"))?;
        match input.get("dimensionsCm") {
            Some(Value::Object(d)) => {
                put(&mut s, "shipment_length", d.get("length"))?;
                put(&mut s, "shipment_width", d.get("width"))?;
                put(&mut s, "shipment_height", d.get("height"))?;
            }
            d if !truthy(d) => {}
            _ => return Err(port("dimensionsCm is not an object")),
        }
        s.insert("quantity".into(), json!(quantity));
        s.insert("total_amount".into(), json!(value));
        s.insert("commodity_value".into(), json!(value));
        s.insert("products_desc".into(), json!(desc));
        s.insert("pickup_location".into(), json!(place));
        s.insert("waybill".into(), json!(waybill));
        address_fields(&mut s, "return_", from)?;
        s.insert("seller_name".into(), json!(self.client_name));
        Ok(json!({ "shipments": [Value::Object(s)], "pickup_location": { "name": place } }))
    }

    /// `delhiveryReturnPayload`: the shopper (`from`) is the consignee, the warehouse (`to`)
    /// takes the `return_*` keys.
    fn return_payload(&self, input: &Value, waybill: &str) -> CResult<Value> {
        let from = address_obj(input, "from")?;
        let to = address_obj(input, "to")?;
        let (quantity, desc) = lines_of(input)?;
        let value = rupees(input.get("valuePaise"), "valuePaise")?;
        let mut s = Map::new();
        address_fields(&mut s, "", from)?;
        put(&mut s, "order", input.get("reference"))?;
        s.insert("payment_mode".into(), json!("Pickup"));
        s.insert("cod_amount".into(), json!("0"));
        put(&mut s, "weight", input.get("weightGrams"))?;
        s.insert("quantity".into(), json!(quantity));
        s.insert("total_amount".into(), json!(value));
        s.insert("commodity_value".into(), json!(value));
        s.insert("products_desc".into(), json!(desc));
        s.insert("pickup_location".into(), json!(self.pickup_location));
        s.insert("waybill".into(), json!(waybill));
        address_fields(&mut s, "return_", to)?;
        s.insert("seller_name".into(), json!(self.client_name));
        Ok(json!({ "shipments": [Value::Object(s)], "pickup_location": { "name": self.pickup_location } }))
    }

    fn form_body(payload: &Value) -> String {
        format!("format=json&data={}", enc(&serde_json::to_string(payload).unwrap_or_default()))
    }

    async fn create_shipment_inner(&self, input: &Value) -> CResult<Value> {
        // Every shape check runs before the waybill is reserved: nothing hands back after a call.
        self.shipment_payload(input, "")?;
        let waybill = self.reserve_waybill().await?;
        let payload = self.shipment_payload(input, &waybill)?;
        let result = self.post_form("/api/cmu/create.json", Self::form_body(&payload)).await?;
        let Some(assigned) = booked_waybill(&result).map_err(after_send)? else {
            let detail = refusal_words(&result).map_err(after_send)?;
            if no_warehouse(&detail) {
                let name = payload["pickup_location"]["name"].as_str().unwrap_or_default().to_string();
                return Err(self.fail(
                    Kind::Rejected,
                    format!("Delhivery has no pickup location named \"{name}\". Open Delhivery One → Settings → Pickup locations, copy the name exactly (Test mode uses Delhivery's staging account, which has its own pickup locations), then paste it in Apps → Delhivery → Connect → Pickup location name, or in Settings → Locations → courier pickup."),
                    None,
                    Some(json!({ "code": "no_pickup_location", "pickupLocationName": name })),
                    None,
                ));
            }
            return Err(CourierErr::courier(Kind::Rejected, ID, format!("Delhivery rejected the shipment: {detail}")));
        };
        Ok(json!({ "waybill": assigned, "providerRef": assigned, "labelViaProvider": true }))
    }

    async fn create_return_inner(&self, input: &Value) -> CResult<Value> {
        self.return_payload(input, "")?;
        let waybill = self.reserve_waybill().await?;
        let payload = self.return_payload(input, &waybill)?;
        let result = self.post_form("/api/cmu/create.json", Self::form_body(&payload)).await?;
        let Some(assigned) = booked_waybill(&result).map_err(after_send)? else {
            let detail = refusal_words(&result).map_err(after_send)?;
            return Err(CourierErr::courier(Kind::Rejected, ID, format!("Delhivery rejected the return pickup: {detail}")));
        };
        Ok(json!({ "waybill": assigned, "providerRef": assigned }))
    }

    /// `fetchDelhiveryLabel`.
    async fn label_inner(&self, waybill: &str) -> CResult<Vec<u8>> {
        let res = fetch_raw(self.req(Method::GET, &format!("/api/p/packing_slip?wbns={}&pdf=true", enc(waybill)))).await?;
        if res.content_type.contains("application/pdf") {
            return Ok(res.body);
        }
        let slip = courier_json(ID, &utf8_text(&res.body))?;
        let packages = slip_packages(&slip)?;
        let pkg = find_package(packages, |p| {
            let wbn = p.and_then(|m| m.get("wbn"));
            !truthy(wbn) || matches!(wbn, Some(Value::String(w)) if w == waybill)
        })?;
        let link = pkg.and_then(|p| p.get("pdf_download_link"));
        if truthy(link) {
            let Some(Value::String(link)) = link else { return Err(port("pdf_download_link is not text")) };
            let file = fetch_raw(request(Method::GET, link)).await?;
            if !is_pdf(&file.body) {
                return Err(CourierErr::courier(Kind::BadResponse, ID, "Delhivery label link was not a PDF."));
            }
            return Ok(file.body);
        }
        let inline = pkg.and_then(|p| p.get("pdf_encoding"));
        if truthy(inline) {
            let Some(Value::String(b64)) = inline else { return Err(port("pdf_encoding is not text")) };
            let engines = [&base64::engine::general_purpose::STANDARD, &base64::engine::general_purpose::STANDARD_NO_PAD];
            let Some(body) = engines.iter().find_map(|e| e.decode(b64).ok()) else {
                return Err(port("pdf_encoding is not strict base64 (Buffer.from reads it loosely)"));
            };
            if is_pdf(&body) {
                return Ok(body);
            }
        }
        let said = packing_slip_refusal(&slip, waybill)?;
        if !said.is_empty() {
            return Err(self.fail(Kind::Rejected, format!("Delhivery did not hand over the label for {waybill}: {said}"), None, None, Some(said)));
        }
        Err(self.fail(
            Kind::BadResponse,
            format!("Delhivery has no label for {waybill} yet. Try again in a minute, or print it from Delhivery One."),
            None,
            Some(json!({ "code": "label_not_ready" })),
            None,
        ))
    }

    /// `requestDelhiveryPickup` (no place named: the Connect page's).
    async fn pickup_inner(&self, input: &Value) -> CResult<Value> {
        let place = or_text(input.get("pickupLocationName"), &self.pickup_location)?;
        let from = need_str(input, "timeFrom")?;
        static HM: OnceLock<regex::Regex> = OnceLock::new();
        let time = if re(&HM, r"^[0-9]{1,2}:[0-9]{2}$").is_match(from) { format!("{from:0>5}:00") } else { from.to_string() };
        let mut body = Map::new();
        body.insert("pickup_location".into(), json!(place));
        body.insert("pickup_time".into(), json!(time));
        put(&mut body, "pickup_date", input.get("date"))?;
        put(&mut body, "expected_package_count", input.get("expectedPackageCount"))?;
        let req = self
            .req(Method::POST, "/fm/request/new/")
            .header("Content-Type", "application/json")
            .body(serde_json::to_string(&Value::Object(body)).unwrap_or_default())
            .timeout(std::time::Duration::from_millis(TIMEOUT_MS));
        let unreachable = |e: reqwest::Error| {
            if e.is_timeout() {
                CourierErr::courier(Kind::Timeout, ID, "Delhivery did not answer in time.")
            } else {
                CourierErr::courier(Kind::Unavailable, ID, "Could not reach Delhivery.")
            }
        };
        super::courier_core::mark_sent();
        let res = req.send().await.map_err(unreachable)?;
        let status = res.status().as_u16();
        let ok = res.status().is_success();
        let text = utf8_text(&res.bytes().await.map_err(unreachable)?);
        self.read_pickup(&place, status, ok, &text).map_err(after_send)
    }

    fn read_pickup(&self, place: &str, status: u16, ok: bool, text: &str) -> CResult<Value> {
        let empty = Map::new();
        let parsed = serde_json::from_str::<Value>(text).ok();
        let body = match &parsed {
            Some(Value::Object(m)) => m,
            _ => &empty,
        };
        let pickup_id = body.get("pickup_id");
        if ok && (truthy(pickup_id) || truthy(body.get("pr_exist"))) {
            let id = if truthy(pickup_id) { js_string(pickup_id, "pickup_id")? } else { "existing".to_string() };
            return Ok(json!({ "providerPickupId": id }));
        }
        let said = delhivery_said(body, text)?;
        static INVALID: OnceLock<regex::Regex> = OnceLock::new();
        if no_warehouse(&said) || re(&INVALID, "(?i-u)invalid pickup location").is_match(&said) {
            return Err(self.fail(
                Kind::Rejected,
                format!("Delhivery has no pickup location named \"{place}\", so the pickup was not requested. Copy the exact name from Delhivery One → Settings → Pickup locations."),
                Some(status),
                Some(json!({ "code": "no_pickup_location", "pickupLocationName": place })),
                None,
            ));
        }
        static EXISTS: OnceLock<regex::Regex> = OnceLock::new();
        if truthy(body.get("pr_exist")) || re(&EXISTS, "(?i-u)already (exists|been|raised|created|scheduled)").is_match(&said) {
            return Ok(json!({ "providerPickupId": "existing" }));
        }
        if let Some(words) = wallet_refusal(&said) {
            return Err(self.fail(Kind::Rejected, words, Some(status), None, None));
        }
        static TOKEN: OnceLock<regex::Regex> = OnceLock::new();
        if (status == 401 || status == 403) && (said.is_empty() || re(&TOKEN, "(?i-u)token|credential|authenticat|authori[sz]|permission").is_match(&said)) {
            let tail = if said.is_empty() { ".".to_string() } else { format!(": {said}") };
            return Err(self.fail(Kind::Auth, format!("Delhivery rejected the API token for the pickup request{tail} Check the token in Apps → Delhivery → Connect."), Some(status), None, None));
        }
        let tail = if said.is_empty() { ".".to_string() } else { format!(": {said}") };
        Err(self.fail(Kind::Rejected, format!("Delhivery did not take the pickup request{tail}"), Some(status), None, None))
    }

    /// `checkServiceability`.
    async fn serviceability_inner(&self, query: &Value) -> CResult<Value> {
        let destination = need_str(query, "destinationPincode")?;
        let origin = need_str(query, "originPincode")?;
        let data = self.get_json(&format!("/c/api/pin-codes/json/?filter_codes={}", enc(destination))).await?;
        let Some(entry) = postal_entry(&data)? else {
            return Ok(json!({
                "provider": ID,
                "serviceable": false,
                "codAvailable": false,
                "prepaidAvailable": false,
                "minTransitDays": null,
                "maxTransitDays": null,
                "reason": "Delhivery does not currently deliver to this PIN code.",
            }));
        };
        if embargoed(entry)? {
            return Ok(json!({
                "provider": ID,
                "serviceable": false,
                "codAvailable": false,
                "prepaidAvailable": false,
                "minTransitDays": null,
                "maxTransitDays": null,
                "reason": "Delhivery has this PIN code under embargo: it is not taking parcels there.",
                "notServed": "embargo",
            }));
        }
        let tat = self.transit_days(origin, destination, self.mode).await?;
        Ok(json!({
            "provider": ID,
            "serviceable": true,
            "codAvailable": is_yes(entry.get("cod")),
            "prepaidAvailable": is_yes(entry.get("pre_paid")),
            "minTransitDays": tat,
            "maxTransitDays": tat,
            "reason": null,
        }))
    }

    /// `verifyCredentials`: the token against PIN 110001 (plain fetch, not the lookup pool).
    async fn verify_inner(&self) -> CResult<Value> {
        match self.get_json("/c/api/pin-codes/json/?filter_codes=110001").await {
            Ok(_) => Ok(json!({ "ok": true, "message": format!("Connected to Delhivery at {}.", self.base) })),
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                "ok": false,
                "message": "Delhivery rejected the token. Check it is the API token for this account, and that the base URL matches the environment it was issued for - a staging token fails against production.",
            })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(e @ CourierErr::Port(_)) => Err(e),
        }
    }
}

#[cfg(test)]
mod wallet_refusal_tests {
    #[test]
    fn words_delhiverys_low_wallet_refusal() {
        let w = super::wallet_refusal("prepaid: Client wallet balance is 81.32 which is less than 500.0").unwrap();
        assert!(w.starts_with("Delhivery wallet has ₹81.32, under the ₹500 Delhivery needs"));
        assert!(w.contains("Delhivery One"));
        assert!(super::wallet_refusal("Invalid pickup location").is_none());
    }
}
