//! Delhivery (packages/shipping-delhivery): `validateConfig`, tracking (`trackMany`, `track`),
//! Cancel Order (`/api/p/edit`) and the failed-delivery answer (`/api/p/update`).
//!
//! Not ported yet (the flow hands back): booking, return pickups, labels, pickups, rates,
//! serviceability and the webhook.

use super::courier_core::{courier_fetch, courier_json, enc, request, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS};
use chrono::{NaiveDate, TimeZone, Utc};
use reqwest::Method;
use serde_json::{json, Map, Value};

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
    const TIME: &str = r"(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?";
    let ymd = YMD.get_or_init(|| regex::Regex::new(&format!(r"^(\d{{4}})[-/.](\d{{1,2}})[-/.](\d{{1,2}}){TIME}$")).expect("ymd"));
    let dmy = DMY.get_or_init(|| regex::Regex::new(&format!(r"^(\d{{1,2}})[-/.](\d{{1,2}})[-/.](\d{{4}}){TIME}$")).expect("dmy"));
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
