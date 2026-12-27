//! DTDC (packages/shipping-dtdc): `validateConfig`, `checkServiceability` (DTDC's public PIN
//! lookup), `createShipment` (Shipsy softdata booking, then the 4x6 label stream, whose failure
//! never undoes the booking), `cancel`, `track` (the separate tracking service: a token from its
//! own login, cached an hour, logged in again once on a 401/403) and `verifyCredentials`.
//!
//! DTDC has no rates, pickup, trackMany, getLabel, NDR or return pickup in TS either (`fetchLabel`
//! is not the contract's `getLabel`).
//!
//! The label after a booking comes back as `labelDocument: { contentType, bodyBase64 }` (TS has
//! `body: Uint8Array`, which has no JSON form). Shared JS helpers live in `courier_bluedart`.

use super::courier_bluedart::{digits10, index0, india_day, js_date_utc, js_iso, js_string_any, label_document, need_str, str_or_nullish, strict_b64, strict_eq, swallow, thrown, has_word, now_f};
use super::courier_core::{
    courier_fetch, courier_fetch_bytes, courier_json, enc, form_query, js_coalesce, js_json, js_max, js_number, js_oprop, js_or, js_prop, js_put, js_round,
    js_slice16, js_string, js_to_fixed2, js_trim, request, truthy, valid_pincode, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS,
};
use super::courier_delhivery::base_url_problem;
use reqwest::Method;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const ID: &str = "dtdc";
const LABEL: &str = "DTDC";
const BASE_URL: &str = "https://dtdcapi.shipsy.io";
const CAPS: &[&str] = &["serviceability", "create_shipment", "label", "tracking", "cancel"];

const P_SOFTDATA: &str = "/api/customer/integration/consignment/softdata";
const P_LABEL: &str = "/api/customer/integration/consignment/shippinglabel/stream";
const P_CANCEL: &str = "/api/customer/integration/consignment/cancel";
const TRACKING_BASE: &str = "https://blktracksvc.dtdc.com/dtdc-api";
const P_AUTH: &str = "/api/dtdc/authenticate";
const P_TRACK: &str = "/rest/JSONCnTrk/getTrackDetails";
const PINCODE_URL: &str = "https://smarttrack.ctbsplus.dtdc.com/ratecalapi/PincodeApiCall";
const DEFAULT_SERVICE: &str = "B2C PRIORITY";

const BOOKING_TIMEOUT_MS: u64 = 20_000;
const TRACKING_TOKEN_MS: f64 = 60.0 * 60_000.0;
const NOT_SERVED: &str = "DTDC does not currently deliver to this PIN code.";
const EPOCH: &str = "1970-01-01T00:00:00.000Z";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[
            ("apiKey", true),
            ("customerCode", false),
            ("originPincode", false),
            ("serviceType", false),
            ("trackingUsername", false),
            ("trackingPassword", true),
            ("baseUrl", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: true,
        make,
    })
}

struct Dtdc {
    api_key: String,
    customer_code: String,
    service_type: String,
    tracking_username: Option<String>,
    tracking_password: Option<String>,
    base: String,
    tracking_key: String,
}

fn port(why: impl std::fmt::Display) -> CourierErr {
    CourierErr::port(format!("dtdc: {why}"))
}

fn rejected(message: impl Into<String>) -> CourierErr {
    CourierErr::courier(Kind::Rejected, ID, message)
}

fn tracking_tokens() -> &'static Mutex<HashMap<String, (String, f64)>> {
    static T: OnceLock<Mutex<HashMap<String, (String, f64)>>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(HashMap::new()))
}

// ---- validateConfig ---------------------------------------------------------------------------

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors = Vec::new();
    if t("apiKey").is_empty() {
        errors.push("API key is required".to_string());
    }
    if t("customerCode").is_empty() {
        errors.push("customer code is required".into());
    }
    if !valid_pincode(s("originPincode").map(js_trim)) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if t("trackingUsername").is_empty() != t("trackingPassword").is_empty() {
        errors.push("tracking needs both the username and the password".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["shipsy.io", "shipsy.in"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let opt = |k: &str| Some(t(k)).filter(|v| !v.is_empty());
    let (user, pass) = (opt("trackingUsername"), opt("trackingPassword"));
    let key_src = format!("{TRACKING_BASE}\0{}\0{}", user.as_deref().unwrap_or(""), pass.as_deref().unwrap_or(""));
    let tracking_key: String = Sha256::digest(key_src.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    Ok(Box::new(Dtdc {
        api_key: t("apiKey"),
        customer_code: t("customerCode"),
        service_type: opt("serviceType").unwrap_or_else(|| DEFAULT_SERVICE.to_string()),
        tracking_username: user,
        tracking_password: pass,
        base: opt("baseUrl").unwrap_or_else(|| BASE_URL.to_string()).trim_end_matches('/').to_string(),
        tracking_key,
    }))
}

// ---- api.ts -----------------------------------------------------------------------------------

/// `isYes`: "y" or "yes" in any case.
fn is_yes(v: Option<&Value>) -> bool {
    match v {
        Some(Value::String(s)) => {
            let t = js_trim(s);
            t.eq_ignore_ascii_case("y") || t.eq_ignore_ascii_case("yes")
        }
        _ => false,
    }
}

/// `readPincode(body, destination)`.
fn read_pincode(body: &Value, dest: Option<&Value>) -> CResult<(bool, bool)> {
    let zips: &[Value] = match js_prop(Some(body), "ZIPCODE_RESP")? {
        None | Some(Value::Null) => &[],
        Some(Value::Array(a)) => a,
        Some(_) => return Err(thrown(ID, "ZIPCODE_RESP.find is not a function")),
    };
    let mut found = None;
    for z in zips {
        if strict_eq(js_prop(Some(z), "PIN")?, dest) {
            found = Some(z);
            break;
        }
    }
    let entry = found.or(if zips.len() == 1 { zips.first() } else { None });
    let serviceable = is_yes(js_oprop(entry, "SERVFLAG"));
    let mut services: Vec<&Value> = Vec::new();
    for k in ["SERV_LIST", "SERV_LIST_DTLS"] {
        match js_prop(Some(body), k)? {
            None | Some(Value::Null) | Some(Value::String(_)) => {}
            Some(Value::Array(a)) => services.extend(a.iter()),
            Some(_) => return Err(thrown(ID, &format!("{k} is not iterable"))),
        }
    }
    let mut cod = false;
    for s in services {
        match s {
            Value::Null => return Err(thrown(ID, "Object.entries(null)")),
            Value::Object(m) => {
                if m.iter().any(|(k, v)| k.to_ascii_lowercase().contains("cod") && is_yes(Some(v))) {
                    cod = true;
                    break;
                }
            }
            _ => {}
        }
    }
    Ok((serviceable, cod))
}

/// `parseDtdcDate` up to the ms: `ddMMyyyy` + `HHmm`, India time; None when unreadable.
fn parse_dtdc_ms(date: Option<&Value>, time: Option<&Value>) -> CResult<Option<f64>> {
    let trimmed = |v: Option<&Value>, what: &str| -> CResult<String> {
        match v {
            None | Some(Value::Null) => Ok(String::new()),
            Some(Value::String(s)) => Ok(js_trim(s).to_string()),
            Some(_) => Err(thrown(ID, &format!("{what}.trim is not a function"))),
        }
    };
    let d = trimmed(date, "date")?;
    static D: OnceLock<regex::Regex> = OnceLock::new();
    let Some(c) = D.get_or_init(|| regex::Regex::new(r"^([0-9]{2})([0-9]{2})([0-9]{4})$").expect("dtdc date")).captures(&d) else { return Ok(None) };
    let t = trimmed(time, "time")?;
    static T: OnceLock<regex::Regex> = OnceLock::new();
    let (h, mi) = match T.get_or_init(|| regex::Regex::new(r"^([0-9]{2}):?([0-9]{2})").expect("dtdc time")).captures(&t) {
        Some(x) => (x[1].parse::<f64>().unwrap_or(0.0), x[2].parse::<f64>().unwrap_or(0.0)),
        None => (0.0, 0.0),
    };
    let n = |i: usize| c[i].parse::<f64>().unwrap_or(f64::NAN);
    let utc = js_date_utc(n(3), n(2) - 1.0, n(1), h - 5.0, mi - 30.0);
    if utc.is_nan() {
        return Ok(None);
    }
    js_iso(ID, utc)?;
    Ok(Some(utc))
}

/// `mapDtdcStatus`.
fn map_status(code: Option<&str>, text: Option<&str>) -> &'static str {
    let c = code.unwrap_or("").to_uppercase();
    let t = text.unwrap_or("").to_lowercase();
    let has = |w: &str| t.contains(w);
    if c.starts_with("RTO") || has_word(&t, "rto") || has("return to origin") || has("returned to origin") || has("return to shipper") || has("returned to shipper") {
        return "rto";
    }
    if has("not delivered") || has("undelivered") || has("non delivery") || c == "NONDLV" {
        return "in_transit";
    }
    if c == "DLV" || has_word(&t, "delivered") {
        return "delivered";
    }
    if has("cancel") {
        return "cancelled";
    }
    if has("out for delivery") || c == "OUTDLV" {
        return "out_for_delivery";
    }
    if has("softdata") || has("pickup scheduled") || has("pickup awaited") || has("pickup pending") || has("manifest") {
        return "created";
    }
    if c == "BKD" || has_word(&t, "booked") || has("picked up") || has("pickup done") || has("pickup completed") {
        return "picked_up";
    }
    "in_transit"
}

/// `(Math.round(paise) / 100).toFixed(2)`.
fn rupees(v: Option<&Value>) -> CResult<String> {
    js_to_fixed2(js_round(js_number(v)?) / 100.0)
}

/// `(Math.max(50, Math.round(grams)) / 1000).toFixed(3)`.
fn weight_kg(v: Option<&Value>) -> CResult<String> {
    let m = js_max(50.0, js_round(js_number(v)?));
    if m.is_nan() {
        return Ok("NaN".into());
    }
    if m.is_infinite() {
        return Ok("Infinity".into());
    }
    if m >= 1e15 {
        return Err(port("weight too large for toFixed"));
    }
    let k = m as i64;
    Ok(format!("{}.{:03}", k / 1000, k % 1000))
}

/// `party(a)`.
fn party(a: Option<&Value>) -> CResult<Value> {
    let mut m = Map::new();
    js_put(&mut m, "name", js_prop(a, "name")?);
    m.insert("phone".into(), json!(digits10(need_str(ID, js_prop(a, "phone")?, "phone", false)?)));
    m.insert("alternate_phone".into(), json!(""));
    js_put(&mut m, "address_line_1", js_prop(a, "line1")?);
    let empty = json!("");
    js_put(&mut m, "address_line_2", js_coalesce(js_prop(a, "line2")?, Some(&empty)));
    js_put(&mut m, "pincode", js_prop(a, "pincode")?);
    js_put(&mut m, "city", js_prop(a, "city")?);
    js_put(&mut m, "state", js_prop(a, "state")?);
    Ok(Value::Object(m))
}

/// `softdataError(body)`.
fn softdata_error(body: &Value) -> CResult<Option<String>> {
    let row = index0(js_prop(Some(body), "data")?);
    let r = row.as_ref();
    if js_oprop(r, "success") == Some(&Value::Bool(true)) && truthy(js_oprop(r, "reference_number")) {
        return Ok(None);
    }
    let err = js_oprop(Some(body), "error");
    let nested = match err {
        Some(Value::String(_)) => err,
        other => js_oprop(other, "message"),
    };
    let pick = js_or(js_or(js_or(js_oprop(r, "message"), js_oprop(r, "reason")), nested), js_oprop(Some(body), "message"));
    Ok(Some(if truthy(pick) { js_string(pick)? } else { "no detail returned".into() }))
}

// ---- Provider -----------------------------------------------------------------------------------

impl Dtdc {
    async fn post_json(&self, path: &str, body: &Value) -> CResult<Value> {
        let text = js_json(body)?;
        let req = request(Method::POST, &format!("{}{path}", self.base))
            .header("api-key", &self.api_key)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .body(text);
        let r = courier_fetch(ID, req, BOOKING_TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    async fn serviceability_inner(&self, q: &Value) -> CResult<Value> {
        let origin = js_prop(Some(q), "originPincode")?;
        let dest = js_prop(Some(q), "destinationPincode")?;
        let mut b = Map::new();
        js_put(&mut b, "orgPincode", origin);
        js_put(&mut b, "desPincode", dest);
        let req = request(Method::POST, PINCODE_URL).header("Content-Type", "application/json").header("Accept", "application/json").body(js_json(&Value::Object(b))?);
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        let body = courier_json(ID, &r.text)?;
        let (serviceable, cod) = read_pincode(&body, dest)?;
        Ok(json!({
            "provider": ID,
            "serviceable": serviceable,
            "codAvailable": serviceable && cod,
            "prepaidAvailable": serviceable,
            "minTransitDays": null,
            "maxTransitDays": null,
            "reason": if serviceable { Value::Null } else { json!(NOT_SERVED) },
        }))
    }

    /// `softdataConsignment`.
    fn consignment(&self, input: &Value) -> CResult<Value> {
        let cod = js_prop(Some(input), "paymentMode")? == Some(&json!("cod"));
        let service_id = js_prop(Some(input), "serviceId")?;
        let lines = match js_prop(Some(input), "lines")? {
            Some(Value::Array(a)) => a,
            _ => return Err(thrown(ID, "lines.map is not a function")),
        };
        let mut descs = Vec::new();
        for l in lines {
            descs.push(format!("{} x{}", js_string(js_prop(Some(l), "title")?)?, js_string(js_prop(Some(l), "quantity")?)?));
        }
        let description = js_slice16(&descs.join(", "), 100)?;
        let from = js_prop(Some(input), "from")?;
        let to = js_prop(Some(input), "to")?;
        let mut m = Map::new();
        m.insert("customer_code".into(), json!(self.customer_code));
        m.insert("service_type_id".into(), if truthy(service_id) { service_id.cloned().unwrap_or(Value::Null) } else { json!(self.service_type) });
        m.insert("load_type".into(), json!("NON-DOCUMENT"));
        m.insert("description".into(), json!(description));
        m.insert("dimension_unit".into(), json!("cm"));
        m.insert("length".into(), json!("10"));
        m.insert("width".into(), json!("10"));
        m.insert("height".into(), json!("10"));
        m.insert("weight_unit".into(), json!("kg"));
        m.insert("weight".into(), json!(weight_kg(js_prop(Some(input), "weightGrams")?)?));
        m.insert("declared_value".into(), json!(rupees(js_prop(Some(input), "valuePaise")?)?));
        m.insert("num_pieces".into(), json!("1"));
        m.insert("origin_details".into(), party(from)?);
        m.insert("destination_details".into(), party(to)?);
        m.insert("return_details".into(), party(from)?);
        m.insert("customer_reference_number".into(), json!(js_string(js_prop(Some(input), "orderNumber")?)?));
        m.insert("cod_collection_mode".into(), json!(if cod { "cash" } else { "" }));
        m.insert("cod_amount".into(), json!(if cod { rupees(js_prop(Some(input), "codAmountPaise")?)? } else { String::new() }));
        m.insert("commodity_id".into(), json!("99"));
        m.insert("is_risk_surcharge_applicable".into(), json!(false));
        m.insert("reference_number".into(), json!(""));
        Ok(Value::Object(m))
    }

    async fn create_inner(&self, input: &Value) -> CResult<Value> {
        let payload = json!({ "consignments": [self.consignment(input)?] });
        let body = self.post_json(P_SOFTDATA, &payload).await?;
        if let Some(reason) = softdata_error(&body)? {
            return Err(rejected(format!("DTDC rejected the shipment: {reason}")));
        }
        let row = index0(js_oprop(Some(&body), "data"));
        let waybill = js_oprop(row.as_ref(), "reference_number").cloned().unwrap_or(Value::Null);
        // `.catch(() => null)`: the booking stands even when the label fails.
        let label = swallow(self.fetch_label(&waybill).await)?.flatten();
        let mut out = Map::new();
        out.insert("waybill".into(), waybill.clone());
        out.insert("providerRef".into(), waybill);
        if let Some(l) = label {
            out.insert("labelDocument".into(), label_document(&l));
        }
        Ok(Value::Object(out))
    }

    /// `fetchLabel`: the 4x6 label PDF bytes, or None.
    async fn fetch_label(&self, waybill: &Value) -> CResult<Option<Vec<u8>>> {
        let q = form_query(&[("reference_number", js_string_any(Some(waybill))?), ("label_code", "SHIP_LABEL_4X6".into()), ("label_format", "pdf".into())]);
        let req = request(Method::GET, &format!("{}{P_LABEL}?{q}", self.base)).header("api-key", &self.api_key).header("Accept", "application/pdf, application/json");
        let r = courier_fetch_bytes(ID, req, BOOKING_TIMEOUT_MS).await?;
        if r.content_type.contains("json") {
            let text = String::from_utf8_lossy(&r.bytes);
            let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
            let j = courier_json(ID, text)?;
            let b64 = js_coalesce(js_prop(Some(&j), "data")?, js_prop(Some(&j), "label")?);
            if !truthy(b64) {
                return Ok(None);
            }
            return match b64 {
                Some(Value::String(s)) => Ok(Some(strict_b64(ID, s)?)),
                Some(Value::Number(_)) | Some(Value::Bool(_)) => Err(thrown(ID, "Buffer.from of a number")),
                _ => Err(port("label data is a list or object")),
            };
        }
        Ok((!r.bytes.is_empty()).then_some(r.bytes))
    }

    async fn cancel_inner(&self, waybill: &str) -> CResult<()> {
        let body = self.post_json(P_CANCEL, &json!({ "AWBNo": [waybill], "customerCode": self.customer_code })).await?;
        let failure = index0(js_prop(Some(&body), "failures")?);
        let f = failure.as_ref();
        if js_oprop(Some(&body), "success") == Some(&Value::Bool(false)) || truthy(f) {
            let pick = js_or(js_or(js_oprop(f, "reason"), js_oprop(f, "message")), js_oprop(Some(&body), "message"));
            let why = if truthy(pick) { js_string(pick)? } else { "no detail returned".into() };
            return Err(rejected(format!("DTDC could not cancel: {why}")));
        }
        Ok(())
    }

    async fn tracking_token(&self) -> CResult<String> {
        let (Some(user), Some(pass)) = (&self.tracking_username, &self.tracking_password) else {
            return Err(CourierErr::courier(Kind::NotConfigured, ID, "Add the DTDC tracking username and password in Apps → DTDC → Connect to track parcels."));
        };
        if let Some((t, exp)) = tracking_tokens().lock().ok().and_then(|m| m.get(&self.tracking_key).cloned()) {
            if exp > now_f() {
                return Ok(t);
            }
        }
        let refused = || CourierErr::courier(Kind::Auth, ID, "DTDC rejected the tracking username or password.");
        let q = form_query(&[("username", user.clone()), ("password", pass.clone())]);
        let r = match courier_fetch(ID, request(Method::GET, &format!("{TRACKING_BASE}{P_AUTH}?{q}")), TIMEOUT_MS).await {
            Ok(r) => r,
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => return Err(refused()),
            Err(e) => return Err(e),
        };
        let text = js_trim(&r.text).to_string();
        if text.is_empty() || text.starts_with('{') {
            return Err(refused());
        }
        if let Ok(mut m) = tracking_tokens().lock() {
            m.insert(self.tracking_key.clone(), (text.clone(), now_f() + TRACKING_TOKEN_MS));
        }
        Ok(text)
    }

    async fn track_details(&self, waybill: &str) -> CResult<Value> {
        let mut retried = false;
        loop {
            let token = self.tracking_token().await?;
            let body = js_json(&json!({ "trkType": "cnno", "strcnno": waybill, "addtnlDtl": "Y" }))?;
            let req = request(Method::POST, &format!("{TRACKING_BASE}{P_TRACK}"))
                .header("X-Access-Token", token)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .body(body);
            let res = match courier_fetch(ID, req, TIMEOUT_MS).await {
                Ok(r) => courier_json(ID, &r.text),
                Err(e) => Err(e),
            };
            match res {
                Err(CourierErr::Courier { kind: Kind::Auth, .. }) if !retried => {
                    if let Ok(mut m) = tracking_tokens().lock() {
                        m.remove(&self.tracking_key);
                    }
                    retried = true;
                }
                other => return other,
            }
        }
    }

    async fn track_inner(&self, waybill: &str) -> CResult<Value> {
        let data = self.track_details(waybill).await?;
        let header = js_prop(Some(&data), "trackHeader")?;
        if js_oprop(Some(&data), "statusFlag") == Some(&Value::Bool(false)) || !truthy(header) {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "DTDC has no record of this consignment."));
        }
        let details: &[Value] = match js_prop(Some(&data), "trackDetails")? {
            None | Some(Value::Null) => &[],
            Some(Value::Array(a)) => a,
            Some(_) => return Err(thrown(ID, "trackDetails.map is not a function")),
        };
        let mut events: Vec<(String, &'static str, Value)> = Vec::new();
        for d in details {
            let g = |k: &str| js_prop(Some(d), k);
            let at = match parse_dtdc_ms(g("strActionDate")?, g("strActionTime")?)? {
                Some(ms) => js_iso(ID, ms)?,
                None => EPOCH.to_string(),
            };
            let action = str_or_nullish(ID, g("strAction")?, "strAction")?;
            let status = map_status(str_or_nullish(ID, g("strCode")?, "strCode")?, action);
            let mut desc = Vec::new();
            for v in [g("strAction")?, g("sTrRemarks")?] {
                if truthy(v) {
                    desc.push(js_string(v)?);
                }
            }
            let mut ev = Map::new();
            ev.insert("at".into(), json!(at));
            ev.insert("status".into(), json!(status));
            ev.insert("description".into(), json!(desc.join(" - ")));
            let loc = js_or(g("strOrigin")?, g("strDestination")?);
            if truthy(loc) {
                js_put(&mut ev, "location", loc);
            }
            events.push((at, status, Value::Object(ev)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let latest = events.last().map(|e| e.1);
        let expected = match parse_dtdc_ms(js_oprop(header, "strExpectedDeliveryDate"), None)? {
            Some(ms) => Some(india_day(ID, ms)?),
            None => None,
        };
        let no = js_oprop(header, "strShipmentNo");
        let st_v = js_oprop(header, "strStatus");
        let status = if truthy(st_v) { map_status(None, str_or_nullish(ID, st_v, "strStatus")?) } else { latest.unwrap_or("created") };
        let mut out = Map::new();
        out.insert("waybill".into(), if truthy(no) { no.cloned().unwrap_or(Value::Null) } else { json!(waybill) });
        out.insert("status".into(), json!(status));
        out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.2).collect()));
        out.insert("trackingUrl".into(), json!(format!("https://www.dtdc.in/trace.asp?strCnno={}", enc(waybill))));
        if let Some(e) = expected {
            out.insert("expectedDate".into(), json!(e));
        }
        Ok(Value::Object(out))
    }

    async fn verify_inner(&self) -> CResult<Value> {
        let checked: CResult<()> = async {
            match self.fetch_label(&json!("KOOMERCE-KEY-CHECK")).await {
                Ok(_) => {}
                Err(CourierErr::Courier { kind: Kind::Unavailable, status: Some(s), .. }) if s != 0 && s < 500 => {}
                Err(e) => return Err(e),
            }
            if self.tracking_username.is_some() {
                self.tracking_token().await?;
            }
            Ok(())
        }
        .await;
        match checked {
            Ok(()) => Ok(json!({ "ok": true, "message": format!("Connected to DTDC at {}.", self.base) })),
            Err(CourierErr::Courier { kind: Kind::Auth, message, .. }) => Ok(json!({
                "ok": false,
                "message": if message.contains("tracking") {
                    message
                } else {
                    "DTDC rejected the API key. Check it is the key DTDC sent for this customer code, and that the Test/Live switch matches where it was issued.".to_string()
                },
            })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(e @ CourierErr::Port(_)) => Err(e),
        }
    }
}

impl Courier for Dtdc {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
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
    fn dates_and_status() {
        let ms = parse_dtdc_ms(Some(&json!("20092026")), Some(&json!("1430"))).unwrap().unwrap();
        assert_eq!(js_iso(ID, ms).unwrap(), "2026-09-20T09:00:00.000Z");
        assert_eq!(india_day(ID, parse_dtdc_ms(Some(&json!("20092026")), None).unwrap().unwrap()).unwrap(), "2026-09-20");
        assert_eq!(map_status(Some("NONDLV"), Some("Not Delivered")), "in_transit");
        assert_eq!(map_status(None, Some("Softdata Upload")), "created");
        assert_eq!(weight_kg(Some(&json!(1234.4))).unwrap(), "1.234");
        assert_eq!(weight_kg(Some(&json!(10))).unwrap(), "0.050");
    }
}
