//! Tracking for the couriers asked one parcel at a time with their own login or gateway:
//! Blue Dart, DTDC, Ekart, Shadowfax, DHL Express, FedEx and ShipGlobal (packages/shipping-*).
//! None of them says "no record" (`no_record`): every failure is logged and tried next hour.

use super::super::dates::{iso_ms, js_date_parse, js_date_utc};
use super::{base_of, base_url_in, call, encode_uri_component, err, form_encode, or_str, raw, s, send, sort_events, trimmed, truthy, valid_pincode, CourierErr, Event, Kind, Tracking, R};
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use regex::Regex;
use serde_json::{json, Map, Value as Json};

const EPOCH: &str = "1970-01-01T00:00:00.000Z";
const ACCEPT: (&str, &str) = ("Accept", "application/json");

fn hdr(k: &'static str, v: impl Into<String>) -> (&'static str, String) {
    (k, v.into())
}

fn basic(user: &str, pass: &str) -> String {
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pass}")))
}

fn auth_err(message: &str) -> CourierErr {
    CourierErr { no_record: false, auth: true, message: message.into() }
}

fn re(p: &str) -> Regex {
    Regex::new(p).unwrap()
}

/// `x || undefined` for a string field.
fn nonblank(v: &Json, k: &str) -> Option<String> {
    s(v, k).filter(|t| !t.is_empty()).map(String::from)
}

// ---- building ------------------------------------------------------------------------------------

pub(super) fn create(id: &str, cfg: &Map<String, Json>) -> Option<Kind> {
    let pin = || valid_pincode(raw(cfg, "originPincode").map(str::trim));
    let iec_ok = || trimmed(cfg, "iec").is_none_or(|i| i.len() == 10 && i.bytes().all(|b| b.is_ascii_alphanumeric()));
    let gstin_ok = || trimmed(cfg, "sellerGstin").is_none_or(|g| {
        let g = g.to_uppercase();
        g.len() == 15 && g.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase())
    });
    Some(match id {
        "bluedart" => {
            let area = trimmed(cfg, "originArea").unwrap_or_default();
            let ok = ["clientId", "clientSecret", "loginId", "licenceKey", "customerCode"].iter().all(|k| trimmed(cfg, k).is_some())
                && area.len() == 3
                && area.bytes().all(|b| b.is_ascii_alphabetic())
                && pin()
                && base_url_in(raw(cfg, "baseUrl"), &["bluedart.com"]);
            if !ok {
                return None;
            }
            Kind::Bluedart {
                client_id: trimmed(cfg, "clientId")?,
                client_secret: trimmed(cfg, "clientSecret")?,
                login_id: trimmed(cfg, "loginId")?,
                licence_key: trimmed(cfg, "licenceKey")?,
                token: None,
            }
        }
        "dtdc" => {
            let (u, p) = (trimmed(cfg, "trackingUsername"), trimmed(cfg, "trackingPassword"));
            let ok = trimmed(cfg, "apiKey").is_some()
                && trimmed(cfg, "customerCode").is_some()
                && pin()
                && u.is_some() == p.is_some()
                && base_url_in(raw(cfg, "baseUrl"), &["shipsy.io", "shipsy.in"]);
            if !ok {
                return None;
            }
            Kind::Dtdc { username: u, password: p, token: None }
        }
        "ekart" => {
            let secret_ok = trimmed(cfg, "webhookSecret").is_none_or(|w| (6..=30).contains(&w.encode_utf16().count()));
            let ok = ["clientId", "username", "password", "sellerName", "sellerAddress"].iter().all(|k| trimmed(cfg, k).is_some())
                && pin()
                && gstin_ok()
                && secret_ok
                && base_url_in(raw(cfg, "baseUrl"), &["ekartlogistics.in"]);
            if !ok {
                return None;
            }
            Kind::Ekart
        }
        "shadowfax" => {
            let ok = trimmed(cfg, "apiToken").is_some() && pin() && gstin_ok() && base_url_in(raw(cfg, "baseUrl"), &["shadowfax.in"]);
            if !ok {
                return None;
            }
            Kind::Shadowfax { token: trimmed(cfg, "apiToken")? }
        }
        "dhl-express" => {
            let account = trimmed(cfg, "accountNumber").unwrap_or_default();
            let ok = trimmed(cfg, "apiKey").is_some()
                && trimmed(cfg, "apiSecret").is_some()
                && (6..=12).contains(&account.len())
                && account.bytes().all(|b| b.is_ascii_digit())
                && pin()
                && trimmed(cfg, "originCity").is_some()
                && iec_ok();
            if !ok {
                return None;
            }
            Kind::DhlExpress { auth: basic(&trimmed(cfg, "apiKey")?, raw(cfg, "apiSecret")?) }
        }
        "fedex" => {
            let account = trimmed(cfg, "accountNumber").unwrap_or_default();
            let origin = trimmed(cfg, "originPincode").unwrap_or_default();
            let city = trimmed(cfg, "originCity").unwrap_or_default();
            // All three empty: tracking only. Any one given: shipping, so all three.
            let shipping = !account.is_empty() || !origin.is_empty() || !city.is_empty();
            let ship_ok = !shipping || ((9..=12).contains(&account.len()) && account.bytes().all(|b| b.is_ascii_digit()) && valid_pincode(Some(&origin)) && !city.is_empty());
            let ok = trimmed(cfg, "clientId").is_some() && trimmed(cfg, "clientSecret").is_some() && ship_ok && iec_ok();
            if !ok {
                return None;
            }
            Kind::Fedex { client_id: trimmed(cfg, "clientId")?, client_secret: raw(cfg, "clientSecret")?.to_string(), token: None }
        }
        "shipglobal" => {
            // `email` is the key a login saved before the vendor-API rewrite used.
            let username = match cfg.get("username") {
                Some(Json::String(u)) => u.trim().to_string(),
                Some(Json::Null) | None => raw(cfg, "email").map(str::trim).unwrap_or("").to_string(),
                Some(_) => String::new(),
            };
            let password = raw(cfg, "password").unwrap_or("");
            let ok = !username.is_empty() && !password.is_empty() && pin() && trimmed(cfg, "originCity").is_some() && iec_ok();
            if !ok {
                return None;
            }
            Kind::Shipglobal { auth: basic(&username, password) }
        }
        _ => return None,
    })
}

/// Where each courier's API lives (`live` mode for DHL Express and FedEx; test otherwise).
pub(super) fn base(id: &str, cfg: &Map<String, Json>) -> String {
    let live = raw(cfg, "mode") == Some("live");
    match id {
        "bluedart" => base_of(cfg, "https://apigateway.bluedart.com"),
        "dtdc" => "https://blktracksvc.dtdc.com/dtdc-api".into(),
        "ekart" => base_of(cfg, "https://app.elite.ekartlogistics.in"),
        "shadowfax" => base_of(cfg, "https://dale.shadowfax.in/api"),
        "dhl-express" => if live { "https://express.api.dhl.com/mydhlapi" } else { "https://express.api.dhl.com/mydhlapi/test" }.into(),
        "fedex" => if live { "https://apis.fedex.com" } else { "https://apis-sandbox.fedex.com" }.into(),
        "shipglobal" => "https://app.shipglobal.in".into(),
        _ => String::new(),
    }
}

pub(super) async fn track(http: &reqwest::Client, base: &str, kind: &mut Kind, waybill: &str) -> R<Tracking> {
    match kind {
        Kind::Bluedart { client_id, client_secret, login_id, licence_key, token } => {
            let q = [
                ("handler", "tnt"),
                ("action", "custawbquery"),
                ("loginid", login_id.as_str()),
                ("awb", "awb"),
                ("numbers", waybill),
                ("format", "json"),
                ("lickey", licence_key.as_str()),
                ("verno", "1"),
                ("scan", "1"),
            ]
            .iter()
            .map(|(k, v)| format!("{k}={}", form_encode(v)))
            .collect::<Vec<_>>()
            .join("&");
            let url = format!("{base}/in/transportation/tracking/v1?{q}");
            let mut retried = false;
            let data = loop {
                if token.is_none() {
                    *token = Some(bluedart_token(http, base, client_id, client_secret).await?);
                }
                let headers = [hdr("JWTToken", token.clone().unwrap_or_default()), hdr("Content-Type", "application/json"), hdr(ACCEPT.0, ACCEPT.1)];
                let (status, text) = send(http, "bluedart", "GET", &url, &headers, None).await?;
                if (status == 401 || status == 403) && !retried {
                    *token = None;
                    retried = true;
                    continue;
                }
                if status == 401 || status == 403 {
                    return Err(auth_err("Blue Dart rejected the credentials."));
                }
                if status == 429 {
                    return Err(err("Blue Dart is rate limiting us."));
                }
                let body: Json = if text.is_empty() { json!({}) } else { serde_json::from_str(&text).map_err(|_| err("Blue Dart returned a non-JSON body."))? };
                if !(200..300).contains(&status) {
                    return Err(err(format!("Blue Dart returned HTTP {status}.")));
                }
                break body;
            };
            bluedart_tracking(waybill, &data)
        }
        Kind::Dtdc { username, password, token } => {
            let (Some(user), Some(pass)) = (username.clone(), password.clone()) else {
                return Err(err("Add the DTDC tracking username and password in Apps → DTDC → Connect to track parcels."));
            };
            let mut retried = false;
            let data = loop {
                if token.is_none() {
                    let q = format!("username={}&password={}", form_encode(&user), form_encode(&pass));
                    let (status, text) = send(http, "dtdc", "GET", &format!("{base}/api/dtdc/authenticate?{q}"), &[], None).await?;
                    if status == 401 || status == 403 {
                        return Err(auth_err("DTDC rejected the tracking username or password."));
                    }
                    if !(200..300).contains(&status) {
                        return Err(err(format!("dtdc returned HTTP {status}.")));
                    }
                    let t = text.trim();
                    if t.is_empty() || t.starts_with('{') {
                        return Err(auth_err("DTDC rejected the tracking username or password."));
                    }
                    *token = Some(t.to_string());
                }
                let headers = [hdr("X-Access-Token", token.clone().unwrap_or_default()), hdr("Content-Type", "application/json"), hdr(ACCEPT.0, ACCEPT.1)];
                let body = json!({ "trkType": "cnno", "strcnno": waybill, "addtnlDtl": "Y" }).to_string();
                match call(http, "dtdc", "POST", &format!("{base}/rest/JSONCnTrk/getTrackDetails"), &headers, Some(body)).await {
                    Err(e) if e.auth && !retried => {
                        *token = None;
                        retried = true;
                    }
                    other => break other?,
                }
            };
            dtdc_tracking(waybill, &data)
        }
        Kind::Ekart => {
            let data = call(http, "ekart", "GET", &format!("{base}/api/v1/track/{}", encode_uri_component(waybill)), &[hdr(ACCEPT.0, ACCEPT.1)], None).await?;
            ekart_tracking(waybill, &data)
        }
        Kind::Shadowfax { token } => {
            let token = token.clone();
            let reverse = re(r"^R\d").is_match(waybill);
            for forward in if reverse { [false, true] } else { [true, false] } {
                let path = if forward { format!("/v4/clients/orders/{}/track/", encode_uri_component(waybill)) } else { format!("/v4/clients/requests/{}", encode_uri_component(waybill)) };
                let (data, status) = shadowfax_call(http, base, &token, &path).await?;
                let found = if forward { shadowfax_forward(waybill, &data, status) } else { shadowfax_reverse(waybill, &data, status) };
                if let Some(t) = found {
                    return Ok(t);
                }
            }
            Err(err("Shadowfax has no record of this AWB."))
        }
        Kind::DhlExpress { auth } => {
            let url = format!("{base}/shipments/{}/tracking?trackingView=all-checkpoints&levelOfDetail=shipment", encode_uri_component(waybill));
            let (status, text) = send(http, "dhl-express", "GET", &url, &[hdr("Authorization", auth.clone()), hdr(ACCEPT.0, ACCEPT.1)], None).await?;
            if status == 401 || status == 403 {
                return Err(auth_err("DHL Express rejected the API key or secret."));
            }
            if status == 429 || !(200..300).contains(&status) {
                return Err(err(format!("DHL Express returned HTTP {status}.")));
            }
            let data: Json = if text.is_empty() { json!({}) } else { serde_json::from_str(&text).map_err(|_| err("DHL Express returned a non-JSON body."))? };
            dhl_tracking(waybill, &data)
        }
        Kind::Fedex { client_id, client_secret, token } => {
            if token.is_none() {
                let body = format!("grant_type=client_credentials&client_id={}&client_secret={}", form_encode(client_id), form_encode(client_secret));
                let (status, text) = send(http, "fedex", "POST", &format!("{base}/oauth/token"), &[hdr("Content-Type", "application/x-www-form-urlencoded")], Some(body)).await?;
                if status == 401 || status == 403 || status == 400 {
                    return Err(auth_err("FedEx rejected the API key or secret."));
                }
                if !(200..300).contains(&status) {
                    return Err(err(format!("FedEx returned HTTP {status}.")));
                }
                let out: Json = serde_json::from_str(&text).unwrap_or(json!({}));
                match out.get("access_token").filter(|t| truthy(Some(t))) {
                    Some(Json::String(t)) => *token = Some(t.clone()),
                    _ => return Err(err("FedEx sent no access token.")),
                }
            }
            let headers = [
                hdr("Authorization", format!("Bearer {}", token.clone().unwrap_or_default())),
                hdr("Content-Type", "application/json"),
                hdr(ACCEPT.0, ACCEPT.1),
                hdr("X-locale", "en_US"),
            ];
            let body = json!({ "includeDetailedScans": true, "trackingInfo": [{ "trackingNumberInfo": { "trackingNumber": waybill } }] }).to_string();
            let (status, text) = send(http, "fedex", "POST", &format!("{base}/track/v1/trackingnumbers"), &headers, Some(body)).await?;
            if status == 401 || status == 403 {
                *token = None;
                return Err(auth_err("FedEx rejected the credentials."));
            }
            if status == 429 || !(200..300).contains(&status) {
                return Err(err(format!("FedEx returned HTTP {status}.")));
            }
            let data: Json = serde_json::from_str(&text).map_err(|_| err("FedEx returned a non-JSON body."))?;
            fedex_tracking(waybill, &data)
        }
        Kind::Shipglobal { auth } => {
            let headers = [hdr(ACCEPT.0, ACCEPT.1), hdr("Content-Type", "application/json"), hdr("Authorization", auth.clone())];
            let body = json!({ "tracking": waybill }).to_string();
            let (status, text) = send(http, "shipglobal", "POST", &format!("{base}/apiv1/tools/tracking"), &headers, Some(body)).await?;
            let parsed: Option<Json> = if text.is_empty() { Some(json!({})) } else { serde_json::from_str(&text).ok() };
            let ok = (200..300).contains(&status);
            let Some(parsed) = parsed else { return Err(err(format!("ShipGlobal returned HTTP {status}."))) };
            if status == 401 || status == 403 || parsed.get("error_code").and_then(Json::as_str) == Some("EA_401") {
                return Err(auth_err("ShipGlobal refused the login."));
            }
            if status == 429 || !ok || parsed.get("success") == Some(&Json::Bool(false)) {
                return Err(err(format!("ShipGlobal returned HTTP {status}.")));
            }
            Ok(shipglobal_tracking(waybill, &parsed))
        }
        _ => Err(err("not one of these couriers")),
    }
}

// ---- Blue Dart (packages/shipping-bluedart/src/{gateway,api,bluedart}.ts) -----------------------

/// The gateway token (`GET /in/transportation/token/v1/login`): JSON `{JWTToken}`, a JSON
/// string, or the bare token as text.
async fn bluedart_token(http: &reqwest::Client, base: &str, client_id: &str, client_secret: &str) -> R<String> {
    let headers = [hdr("ClientID", client_id), hdr("clientSecret", client_secret), hdr(ACCEPT.0, ACCEPT.1)];
    let (status, text) = send(http, "bluedart", "GET", &format!("{base}/in/transportation/token/v1/login"), &headers, None).await?;
    if status == 401 || status == 403 || status == 400 {
        return Err(auth_err("Blue Dart rejected the Client ID or secret."));
    }
    if !(200..300).contains(&status) {
        return Err(err(format!("Blue Dart returned HTTP {status}.")));
    }
    let token = match serde_json::from_str::<Json>(&text) {
        Ok(Json::String(t)) => t,
        Ok(Json::Object(o)) => o.get("JWTToken").and_then(Json::as_str).unwrap_or("").to_string(),
        Ok(_) => String::new(),
        Err(_) => text.trim().to_string(),
    };
    if token.is_empty() {
        return Err(err("Blue Dart returned no token."));
    }
    Ok(token)
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/// `parseBluedartDate(date, time)`.
fn bluedart_date(date: Option<&str>, time: Option<&str>) -> Option<String> {
    let date = date.filter(|d| !d.is_empty())?;
    if let Some(c) = re(r"/Date\((-?\d+)").captures(date) {
        let ms: i64 = c[1].parse().ok()?;
        return Some(iso_ms(DateTime::<Utc>::from_timestamp_millis(ms)?));
    }
    let hm = re(r"^(\d{1,2}):?(\d{2})").captures(time.unwrap_or("")).map(|c| (c[1].parse::<i64>().unwrap_or(0), c[2].parse::<i64>().unwrap_or(0))).unwrap_or((0, 0));
    if let Some(c) = re(r"^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s](\d{4})").captures(date.trim()) {
        let month = MONTHS.iter().position(|m| *m == c[2].to_lowercase())? as i64;
        let at = js_date_utc(c[3].parse().ok()?, month, c[1].parse().ok()?, hm.0 - 5, hm.1 - 30, 0)?;
        return Some(iso_ms(at));
    }
    js_date_parse(date).map(iso_ms)
}

/// `mapBluedartStatus`.
pub fn map_bluedart(status_type: Option<&str>, status: Option<&str>) -> &'static str {
    let t = status_type.unwrap_or("").to_uppercase();
    let text = status.unwrap_or("").to_lowercase();
    if t == "RT" || re(r"\brto\b|return(ed)? to (origin|shipper)|returned").is_match(&text) {
        return "rto";
    }
    if t == "DL" || re(r"\bdelivered\b").is_match(&text) {
        return if re(r"not delivered|undelivered").is_match(&text) { "in_transit" } else { "delivered" };
    }
    if text.contains("cancel") {
        return "cancelled";
    }
    if text.contains("out for delivery") {
        return "out_for_delivery";
    }
    if re(r"shipment data received|manifest|awb generated|waybill generated").is_match(&text) {
        return "created";
    }
    if t == "PU" || re(r"picked up|pickup (done|completed)").is_match(&text) {
        return "picked_up";
    }
    "in_transit"
}

fn bluedart_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let list = data.get("ShipmentData").and_then(|d| d.get("Shipment"));
    let shipment = match list {
        Some(Json::Array(a)) => a.first(),
        other => other,
    };
    let Some(shipment) = shipment.filter(|x| truthy(Some(x))) else { return Err(err("Blue Dart has no record of this waybill.")) };
    let raw_scans: Vec<Json> = match shipment.get("Scans") {
        Some(Json::Array(a)) => a.iter().map(|x| x.get("ScanDetail").cloned().unwrap_or(Json::Null)).collect(),
        Some(o @ Json::Object(_)) => o.get("ScanDetail").and_then(Json::as_array).cloned().unwrap_or_default(),
        _ => vec![],
    };
    let mut events: Vec<Event> = raw_scans
        .iter()
        .filter(|d| truthy(Some(d)))
        .map(|d| Event {
            at: bluedart_date(s(d, "ScanDate"), s(d, "ScanTime")).unwrap_or_else(|| EPOCH.into()),
            status: map_bluedart(s(d, "ScanType"), s(d, "Scan")),
            description: s(d, "Scan").unwrap_or("").to_string(),
            location: d.get("ScannedLocation").cloned(),
        })
        .collect();
    sort_events(&mut events);
    let expected = bluedart_date(s(shipment, "ExpectedDeliveryDate"), None).and_then(|e| india_day(&e));
    Ok(Tracking {
        waybill: s(shipment, "WaybillNo").map(String::from).unwrap_or_else(|| waybill.to_string()),
        status: map_bluedart(s(shipment, "StatusType"), s(shipment, "Status")),
        events,
        tracking_url: Some(json!(format!("https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo={}", encode_uri_component(waybill)))),
        expected_date: expected,
    })
}

/// The India calendar day of an ISO instant (`indiaDay`).
fn india_day(iso: &str) -> Option<String> {
    let t = DateTime::parse_from_rfc3339(iso).ok()?.with_timezone(&Utc);
    Some((t + Duration::minutes(330)).format("%Y-%m-%d").to_string())
}

// ---- DTDC (packages/shipping-dtdc/src/{api,dtdc}.ts) --------------------------------------------

/// `parseDtdcDate`: `ddMMyyyy` + `HHmm`, India time.
fn dtdc_date(date: Option<&str>, time: Option<&str>) -> Option<String> {
    let c = re(r"^(\d{2})(\d{2})(\d{4})$").captures(date.unwrap_or("").trim())?;
    let t = re(r"^(\d{2}):?(\d{2})").captures(time.unwrap_or("").trim()).map(|t| (t[1].parse::<i64>().unwrap_or(0), t[2].parse::<i64>().unwrap_or(0))).unwrap_or((0, 0));
    let at = js_date_utc(c[3].parse().ok()?, c[2].parse::<i64>().ok()? - 1, c[1].parse().ok()?, t.0 - 5, t.1 - 30, 0)?;
    Some(iso_ms(at))
}

/// `mapDtdcStatus`.
pub fn map_dtdc(code: Option<&str>, text: Option<&str>) -> &'static str {
    let c = code.unwrap_or("").to_uppercase();
    let t = text.unwrap_or("").to_lowercase();
    if c.starts_with("RTO") || re(r"\brto\b|return(ed)? to (origin|shipper)").is_match(&t) {
        return "rto";
    }
    if re(r"not delivered|undelivered|non delivery").is_match(&t) || c == "NONDLV" {
        return "in_transit";
    }
    if c == "DLV" || re(r"\bdelivered\b").is_match(&t) {
        return "delivered";
    }
    if t.contains("cancel") {
        return "cancelled";
    }
    if t.contains("out for delivery") || c == "OUTDLV" {
        return "out_for_delivery";
    }
    if re(r"softdata|pickup (scheduled|awaited|pending)|manifest").is_match(&t) {
        return "created";
    }
    if c == "BKD" || re(r"\bbooked\b|picked up|pickup (done|completed)").is_match(&t) {
        return "picked_up";
    }
    "in_transit"
}

fn dtdc_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let header = data.get("trackHeader").filter(|h| truthy(Some(h)));
    let Some(header) = header.filter(|_| data.get("statusFlag") != Some(&Json::Bool(false))) else {
        return Err(err("DTDC has no record of this consignment."));
    };
    let mut events: Vec<Event> = data
        .get("trackDetails")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|d| Event {
            at: dtdc_date(s(d, "strActionDate"), s(d, "strActionTime")).unwrap_or_else(|| EPOCH.into()),
            status: map_dtdc(s(d, "strCode"), s(d, "strAction")),
            description: [s(d, "strAction"), s(d, "sTrRemarks")].into_iter().flatten().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" - "),
            location: nonblank(d, "strOrigin").or_else(|| nonblank(d, "strDestination")).map(Json::from),
        })
        .collect();
    sort_events(&mut events);
    let status = match nonblank(header, "strStatus") {
        Some(st) => map_dtdc(None, Some(&st)),
        None => events.last().map(|e| e.status).unwrap_or("created"),
    };
    let expected = dtdc_date(s(header, "strExpectedDeliveryDate"), None).and_then(|e| india_day(&e));
    Ok(Tracking {
        waybill: nonblank(header, "strShipmentNo").unwrap_or_else(|| waybill.to_string()),
        status,
        events,
        tracking_url: Some(json!(format!("https://www.dtdc.in/trace.asp?strCnno={}", encode_uri_component(waybill)))),
        expected_date: expected,
    })
}

// ---- Ekart (packages/shipping-ekart/src/{ekart,mapping}.ts) -------------------------------------

/// `msToIso`: a number of milliseconds as an ISO instant; outside JS's date range it throws.
fn ms_to_iso(v: Option<&Json>) -> R<Option<String>> {
    let Some(ms) = v.and_then(Json::as_f64) else { return Ok(None) };
    let ms = ms.trunc();
    if ms.abs() > 8.64e15 {
        return Err(err("Invalid time value"));
    }
    Ok(DateTime::<Utc>::from_timestamp_millis(ms as i64).map(iso_ms))
}

/// `mapEkartStatus`.
pub fn map_ekart(status: Option<&str>) -> &'static str {
    let s = status.unwrap_or("").trim().to_lowercase();
    if s.starts_with("rto") || s == "seller rto requested" {
        return "rto";
    }
    match s.as_str() {
        "delivered" => "delivered",
        "lost" => "lost",
        "cancelled" | "seller cancelled" | "pickup cancelled" => "cancelled",
        "out for delivery" => "out_for_delivery",
        "picked up" => "picked_up",
        "order placed" | "pickup pending" | "pickup scheduled" | "out for pickup" | "not picked" | "not serviceable" => "created",
        _ => "in_transit",
    }
}

/// Ekart's `scanDescription`.
fn ekart_description(d: &Json) -> String {
    let text = or_str(&[s(d, "desc"), s(d, "status")]);
    let ndr = nonblank(d, "ndrStatus");
    let attempt = ndr.is_some() || s(d, "status").unwrap_or("").to_lowercase() == "undelivered";
    if !attempt || re(r"(?i)undeliver|ndr").is_match(&text) {
        return text;
    }
    let parts: Vec<String> = [ndr, Some(text)].into_iter().flatten().filter(|p| !p.is_empty()).collect();
    format!("Undelivered: {}", parts.join(", "))
}

fn ekart_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let track = data.get("track").cloned().unwrap_or(Json::Null);
    if !truthy(track.get("status")) {
        return Err(err("Ekart has no record of this shipment."));
    }
    let details: Vec<Json> = match track.get("details").and_then(Json::as_array) {
        Some(a) if !a.is_empty() => a.clone(),
        _ => {
            let mut m = Map::new();
            for k in ["ndrStatus", "status", "ctime", "desc", "location"] {
                if let Some(v) = track.get(k) {
                    m.insert(k.into(), v.clone());
                }
            }
            vec![Json::Object(m)]
        }
    };
    let mut events = Vec::new();
    for d in &details {
        events.push(Event {
            at: ms_to_iso(d.get("ctime"))?.unwrap_or_else(|| EPOCH.into()),
            status: map_ekart(s(d, "status")),
            description: ekart_description(d),
            location: nonblank(d, "location").map(Json::from),
        });
    }
    sort_events(&mut events);
    Ok(Tracking {
        waybill: waybill.to_string(),
        status: map_ekart(s(&track, "status")),
        events,
        tracking_url: Some(json!(format!("https://app.elite.ekartlogistics.in/track/{}", encode_uri_component(waybill)))),
        expected_date: ms_to_iso(data.get("edd"))?.map(|e| e.chars().take(10).collect()),
    })
}

// ---- Shadowfax (packages/shipping-shadowfax/src/{shadowfax,mapping}.ts) -------------------------

/// One call: 304/400/404 come back readable with their status; other failures are errors.
async fn shadowfax_call(http: &reqwest::Client, base: &str, token: &str, path: &str) -> R<(Json, u16)> {
    let headers = [hdr("Authorization", format!("Token {token}")), hdr(ACCEPT.0, ACCEPT.1)];
    let (status, text) = send(http, "shadowfax", "GET", &format!("{base}{path}"), &headers, None).await?;
    let readable = matches!(status, 304 | 400 | 404);
    if !readable {
        if status == 401 || status == 403 {
            return Err(auth_err("shadowfax rejected the credentials."));
        }
        if !(200..300).contains(&status) {
            return Err(err(format!("shadowfax returned HTTP {status}.")));
        }
    }
    let text = if status == 304 { "{}".to_string() } else { text };
    let data = if text.trim().is_empty() { json!({}) } else { serde_json::from_str(&text).map_err(|_| err("shadowfax returned a non-JSON body."))? };
    Ok((data, status))
}

/// `mapShadowfaxStatus`.
pub fn map_shadowfax(raw: Option<&str>) -> &'static str {
    let s = re(r"[\s-]+").replace_all(raw.unwrap_or("").trim().to_lowercase().as_str(), "_").to_string();
    if s == "delivered" {
        return "delivered";
    }
    if s.starts_with("rts") || s.starts_with("rto") || s == "returned_to_client" {
        return "rto";
    }
    if s.starts_with("cancelled") {
        return "cancelled";
    }
    match s.as_str() {
        "ofd" | "out_for_delivery" => "out_for_delivery",
        "picked" | "received_from_client_warehouse" | "recd_at_rev_hub" => "picked_up",
        "new" | "assigned" | "assigned_for_pickup" | "assigned_for_seller_pickup" | "ofp" | "out_for_pickup" | "pickup_not_attempted" | "pickup_on_hold" | "seller_initiated_delay" | "seller_not_contactable" => "created",
        _ => "in_transit",
    }
}

/// Shadowfax's `scanDescription`.
fn shadowfax_description(status_id: Option<&str>, remarks: Option<&str>) -> String {
    let text = or_str(&[remarks, status_id]);
    let id = re(r"[\s-]+").replace_all(status_id.unwrap_or("").to_lowercase().as_str(), "_").to_string();
    let attempt = ["nc", "na", "cid", "on_hold", "not_contactable", "not_attempted"].contains(&id.as_str());
    if attempt && !re(r"(?i)undeliver|ndr").is_match(&text) { format!("Undelivered: {text}") } else { text }
}

/// `shadowfaxTime`: with a zone as it says, else India time (or UTC for reverse pickups).
fn shadowfax_time(raw: Option<&str>, ist: bool) -> String {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return EPOCH.into() };
    let has_zone = re(r"[zZ]|[+-]\d{2}:?\d{2}$").is_match(raw);
    let iso = if has_zone { raw.to_string() } else { format!("{}{}", raw.replacen(' ', "T", 1), if ist { "+05:30" } else { "Z" }) };
    js_date_parse(&iso).map(iso_ms).unwrap_or_else(|| EPOCH.into())
}

/// `a || b` over two string fields.
fn either<'a>(v: &'a Json, a: &str, b: &str) -> Option<&'a str> {
    s(v, a).filter(|x| !x.is_empty()).or_else(|| s(v, b))
}

fn shadowfax_forward(awb: &str, data: &Json, status: u16) -> Option<Tracking> {
    let order = data.get("order_details").filter(|o| truthy(Some(o)))?;
    if status != 200 {
        return None;
    }
    let mut events: Vec<Event> = data
        .get("tracking_details")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|e| Event {
            at: shadowfax_time(s(e, "created"), true),
            status: map_shadowfax(either(e, "status_id", "status")),
            description: shadowfax_description(either(e, "status_id", "status"), s(e, "remarks")),
            location: nonblank(e, "location").map(Json::from),
        })
        .collect();
    sort_events(&mut events);
    Some(Tracking {
        waybill: awb.to_string(),
        status: map_shadowfax(either(order, "status_id", "status")),
        events,
        tracking_url: nonblank(order, "customer_track_url").map(Json::from),
        expected_date: s(order, "promised_delivery_date").map(|d| d.chars().take(10).collect::<String>()).filter(|d| !d.is_empty()),
    })
}

fn shadowfax_reverse(awb: &str, data: &Json, status: u16) -> Option<Tracking> {
    if status != 200 || !truthy(data.get("status")) {
        return None;
    }
    let mut events: Vec<Event> = data
        .get("pickup_request_state_histories")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|h| Event {
            at: shadowfax_time(s(h, "created_at"), false),
            status: map_shadowfax(s(h, "state")),
            description: or_str(&[s(h, "comment"), s(h, "state")]),
            location: nonblank(h, "current_location").map(Json::from),
        })
        .collect();
    sort_events(&mut events);
    Some(Tracking { waybill: awb.to_string(), status: map_shadowfax(s(data, "status")), events, tracking_url: None, expected_date: None })
}

// ---- DHL Express (packages/shipping-dhl-express/src/dhl-express.ts) -----------------------------

/// `mapDhlEvent`.
pub fn map_dhl(code: Option<&str>) -> &'static str {
    match code.unwrap_or("").to_uppercase().as_str() {
        "OK" => "delivered",
        "WC" => "out_for_delivery",
        "PU" => "picked_up",
        "RT" | "RD" => "rto",
        "CA" => "cancelled",
        "SA" | "PL" => "created",
        _ => "in_transit",
    }
}

fn dhl_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let shipment = data
        .get("shipments")
        .and_then(Json::as_array)
        .and_then(|a| a.iter().find(|x| !truthy(x.get("shipmentTrackingNumber")) || s(x, "shipmentTrackingNumber") == Some(waybill)));
    let Some(shipment) = shipment else { return Err(err("DHL Express has no record of this waybill.")) };
    let offset_re = re(r"^[+-]\d{2}:\d{2}$");
    let mut events: Vec<Event> = shipment
        .get("events")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|e| {
            let offset = s(e, "GMTOffset").filter(|o| offset_re.is_match(o)).unwrap_or("+05:30");
            let date = s(e, "date").unwrap_or("1970-01-01");
            let time = s(e, "time").unwrap_or("00:00:00");
            let place = e.get("serviceArea").and_then(|a| a.get(0)).and_then(|a| nonblank(a, "description"));
            Event {
                at: js_date_parse(&format!("{date}T{time}{offset}")).map(iso_ms).unwrap_or_else(|| EPOCH.into()),
                status: map_dhl(s(e, "typeCode")),
                description: or_str(&[s(e, "description"), s(e, "typeCode")]),
                location: place.map(Json::from),
            }
        })
        .collect();
    sort_events(&mut events);
    Ok(Tracking {
        waybill: waybill.to_string(),
        status: events.last().map(|e| e.status).unwrap_or("created"),
        events,
        tracking_url: Some(json!(format!("https://www.dhl.com/in-en/home/tracking/tracking-express.html?submit=1&tracking-id={}", encode_uri_component(waybill)))),
        expected_date: nonblank(shipment, "estimatedDeliveryDate").map(|d| d.chars().take(10).collect()),
    })
}

// ---- FedEx (packages/shipping-fedex/src/fedex.ts) -----------------------------------------------

/// `mapFedexStatus`.
pub fn map_fedex(code: Option<&str>) -> &'static str {
    match code.unwrap_or("").to_uppercase().as_str() {
        "DL" => "delivered",
        "OD" => "out_for_delivery",
        "PU" => "picked_up",
        "RS" | "RP" => "rto",
        "CA" => "cancelled",
        "OC" | "IN" | "PX" => "created",
        _ => "in_transit",
    }
}

fn fedex_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let result = data.pointer("/output/completeTrackResults/0/trackResults/0").filter(|r| truthy(Some(r)));
    let Some(result) = result.filter(|r| !truthy(r.get("error"))) else { return Err(err("FedEx has no record of this tracking number.")) };
    let mut events: Vec<Event> = result
        .get("scanEvents")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|e| {
            let at = match e.get("date") {
                Some(Json::String(d)) => js_date_parse(d).map(iso_ms).unwrap_or_else(|| EPOCH.into()),
                _ => EPOCH.into(),
            };
            let loc = e.get("scanLocation");
            let place = [loc.and_then(|l| nonblank(l, "city")), loc.and_then(|l| nonblank(l, "countryCode"))].into_iter().flatten().collect::<Vec<_>>().join(", ");
            Event {
                at,
                status: map_fedex(either(e, "derivedStatusCode", "eventType")),
                description: or_str(&[s(e, "eventDescription"), s(e, "eventType")]),
                location: (!place.is_empty()).then(|| Json::from(place)),
            }
        })
        .collect();
    sort_events(&mut events);
    let status = match result.get("latestStatusDetail").filter(|l| truthy(Some(l))) {
        Some(l) => map_fedex(either(l, "derivedCode", "code")),
        None => events.last().map(|e| e.status).unwrap_or("created"),
    };
    let expected = result
        .get("dateAndTimes")
        .and_then(Json::as_array)
        .and_then(|a| a.iter().find(|d| s(d, "type") == Some("ESTIMATED_DELIVERY")))
        .and_then(|d| nonblank(d, "dateTime"))
        .map(|d| d.chars().take(10).collect());
    Ok(Tracking {
        waybill: waybill.to_string(),
        status,
        events,
        tracking_url: Some(json!(format!("https://www.fedex.com/fedextrack/?trknbr={}", encode_uri_component(waybill)))),
        expected_date: expected,
    })
}

// ---- ShipGlobal (packages/shipping-shipglobal/src/{shipglobal,mapping}.ts) ----------------------

/// `statusOfEvent`.
pub fn map_shipglobal(code: Option<&str>) -> &'static str {
    let c = code.unwrap_or("").trim().to_uppercase();
    match c.as_str() {
        "SGE_304" => "delivered",
        "SGE_303" | "SGE_501" => "out_for_delivery",
        "SGE_502" | "SGE_504" => "rto",
        "SGE_104" => "picked_up",
        _ if re(r"^SGE_00\d$").is_match(&c) || re(r"^SGE_10[1-3]$").is_match(&c) => "created",
        _ => "in_transit",
    }
}

/// `eventInstant`: "2023-10-03 10:46:11", India time.
fn shipglobal_instant(raw: Option<&str>) -> Option<String> {
    let c = re(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$").captures(raw.unwrap_or("").trim())?;
    let time = if c[2].len() == 5 { format!("{}:00", &c[2]) } else { c[2].to_string() };
    js_date_parse(&format!("{}T{time}+05:30", &c[1])).map(iso_ms)
}

fn shipglobal_tracking(waybill: &str, data: &Json) -> Tracking {
    let mut events: Vec<Event> = data
        .pointer("/data/awbEvents")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let at = shipglobal_instant(s(e, "awb_history_datetime"))?;
            let comment = s(e, "awb_history_comment").unwrap_or("").trim();
            Some(Event {
                at,
                status: map_shipglobal(s(e, "awb_event_code")),
                description: if comment.is_empty() { s(e, "awb_event_code").unwrap_or("").to_string() } else { comment.to_string() },
                location: s(e, "awb_history_location").map(str::trim).filter(|l| !l.is_empty()).map(Json::from),
            })
        })
        .collect();
    sort_events(&mut events);
    Tracking {
        waybill: waybill.to_string(),
        status: events.last().map(|e| e.status).unwrap_or("created"),
        events,
        tracking_url: Some(json!("https://shipglobal.in/tracking/")),
        expected_date: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(bluedart_date(Some("24-Dec-2026"), Some("1430")).as_deref(), Some("2026-12-24T09:00:00.000Z"));
        assert_eq!(bluedart_date(Some("/Date(1766570400000)/"), None).as_deref(), Some("2025-12-24T10:00:00.000Z"));
        assert_eq!(dtdc_date(Some("24122026"), Some("0905")).as_deref(), Some("2026-12-24T03:35:00.000Z"));
        assert_eq!(dtdc_date(Some("32122026"), None).as_deref(), Some("2026-12-31T18:30:00.000Z"));
        assert_eq!(shipglobal_instant(Some("2026-12-24 10:00")).as_deref(), Some("2026-12-24T04:30:00.000Z"));
        assert_eq!(shadowfax_time(Some("2026-12-24 10:00:00"), false), "2026-12-24T10:00:00.000Z");
    }

    #[test]
    fn statuses() {
        assert_eq!(map_bluedart(Some("UD"), Some("Shipment not delivered")), "in_transit");
        assert_eq!(map_dtdc(Some("RTOBKD"), None), "rto");
        assert_eq!(map_shadowfax(Some("Out for delivery")), "out_for_delivery");
        assert_eq!(map_shipglobal(Some(" sge_002 ")), "created");
    }
}
