//! The courier tracking adapters the tracker polls, as the TS packages read them:
//! packages/shipping-{delhivery,rapidshyp,shiprocket,shipway,xpressbees} and the demo courier
//! (packages/shipping/src/fake.ts). Only tracking is ported here: the Connect form check
//! (`validateConfig`), the login each needs, the tracking call and how its answer becomes a
//! `Tracking`. Other couriers are not ported (`ported` is false): the tracker skips them.
//!
//! `WRS_COURIER_FAKE` (tests only): every courier address `https://host/path` goes to
//! `<fake>/courier/host/path` instead, so a parity run never reaches a real courier.

#[path = "couriers_more.rs"]
mod more;

use super::dates::{calendar_day_of, courier_time_to_iso, iso_ms, js_now};
use base64::Engine;
use serde_json::{json, Map, Value as Json};
use std::time::Duration;

/// `COURIER_TIMEOUT_MS`.
const COURIER_TIMEOUT: Duration = Duration::from_secs(6);
const EPOCH: &str = "1970-01-01T00:00:00.000Z";

#[derive(Clone, Debug)]
pub struct Event {
    pub at: String,
    pub status: &'static str,
    pub description: String,
    /// As the courier sent it (a JSON null is kept: TS stores `location: null`).
    pub location: Option<Json>,
}

/// `Tracking` (packages/shipping/src/types.ts).
#[derive(Clone, Debug)]
pub struct Tracking {
    pub waybill: String,
    pub status: &'static str,
    pub events: Vec<Event>,
    /// As the courier sent it (Shiprocket's `track_url` may be null).
    pub tracking_url: Option<Json>,
    pub expected_date: Option<String>,
}

impl Tracking {
    /// What `storableTracking` keeps: event times as ISO instants (adapters already give those),
    /// the expected date a real `YYYY-MM-DD` or left out.
    pub fn storable(mut self) -> Tracking {
        self.expected_date = self.expected_date.as_deref().and_then(calendar_day_of);
        self
    }

    /// The stored JSON (undefined fields left out, as JSON.stringify does).
    pub fn to_json(&self) -> Json {
        let mut o = Map::new();
        o.insert("waybill".into(), json!(self.waybill));
        o.insert("status".into(), json!(self.status));
        let events: Vec<Json> = self
            .events
            .iter()
            .map(|e| {
                let mut m = Map::new();
                m.insert("at".into(), json!(e.at));
                m.insert("status".into(), json!(e.status));
                m.insert("description".into(), json!(e.description));
                if let Some(l) = &e.location {
                    m.insert("location".into(), l.clone());
                }
                Json::Object(m)
            })
            .collect();
        o.insert("events".into(), Json::Array(events));
        if let Some(u) = &self.tracking_url {
            o.insert("trackingUrl".into(), u.clone());
        }
        if let Some(d) = &self.expected_date {
            o.insert("expectedDate".into(), json!(d));
        }
        Json::Object(o)
    }
}

/// A failed tracking call. `no_record`: the courier says it has no record of the waybill
/// (`courierHasNoRecord`); `auth`: it refused the credentials (401/403).
#[derive(Debug)]
pub struct CourierErr {
    pub no_record: bool,
    pub auth: bool,
    pub message: String,
}

impl std::fmt::Display for CourierErr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

fn err(message: impl Into<String>) -> CourierErr {
    CourierErr { no_record: false, auth: false, message: message.into() }
}

type R<T> = Result<T, CourierErr>;

// ---- JS helpers ---------------------------------------------------------------------------------

/// JS truthiness of a JSON value.
pub fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Json::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// A string field, `undefined` for anything else.
fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

/// `a || b || ''` over string fields.
fn or_str(parts: &[Option<&str>]) -> String {
    parts.iter().flatten().find(|p| !p.is_empty()).map(|p| p.to_string()).unwrap_or_default()
}

/// The first ten UTF-16 units of an ASCII date (`slice(0, 10)`).
fn first10(v: &str) -> String {
    v.chars().take(10).collect()
}

/// `encodeURIComponent`.
pub fn encode_uri_component(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `URLSearchParams` value encoding (application/x-www-form-urlencoded).
fn form_encode(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || b"*-._".contains(&b) {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Stable sort by the event time (`a.at.localeCompare(b.at)` over same-shape ISO strings).
fn sort_events(events: &mut [Event]) {
    events.sort_by(|a, b| a.at.cmp(&b.at));
}

// ---- HTTP ---------------------------------------------------------------------------------------

/// The address a call goes to: the courier's, or the test fake's (`WRS_COURIER_FAKE`).
pub fn courier_url(url: &str) -> String {
    match std::env::var("WRS_COURIER_FAKE").ok().filter(|b| !b.is_empty()) {
        Some(base) => match url.strip_prefix("https://") {
            Some(rest) => format!("{}/courier/{rest}", base.trim_end_matches('/')),
            None => url.to_string(),
        },
        None => url.to_string(),
    }
}

/// One request: the status and the body text (a transport failure is an error).
async fn send(http: &reqwest::Client, provider: &str, method: &str, url: &str, headers: &[(&str, String)], body: Option<String>) -> R<(u16, String)> {
    let target = courier_url(url);
    let mut req = match method {
        "POST" => http.post(target),
        "PUT" => http.put(target),
        _ => http.get(target),
    };
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let res = req.timeout(COURIER_TIMEOUT).send().await.map_err(|e| err(format!("Could not reach {provider}: {e}")))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| err(format!("Could not reach {provider}: {e}")))?;
    Ok((status, text))
}

/// `courierFetch` + `courierJson`: 401/403 is an auth failure, any other non-2xx or transport
/// failure an error, a body that is not JSON an error.
async fn call(http: &reqwest::Client, provider: &str, method: &str, url: &str, headers: &[(&str, String)], body: Option<String>) -> R<Json> {
    let (status, text) = send(http, provider, method, url, headers, body).await?;
    if status == 401 || status == 403 {
        return Err(CourierErr { no_record: false, auth: true, message: format!("{provider} rejected the credentials.") });
    }
    if status == 429 {
        return Err(err(format!("{provider} is rate limiting us.")));
    }
    if !(200..300).contains(&status) {
        return Err(err(format!("{provider} returned HTTP {status}.")));
    }
    serde_json::from_str(&text).map_err(|_| err(format!("{provider} returned a non-JSON body ({}).", text.chars().take(120).collect::<String>())))
}

// ---- config checks (factories' validateConfig) --------------------------------------------------

/// `isValidPincode`.
fn valid_pincode(v: Option<&str>) -> bool {
    let Some(v) = v else { return false };
    let cleaned: String = v.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    cleaned.len() == 6 && cleaned.bytes().all(|b| b.is_ascii_digit()) && !cleaned.starts_with('0')
}

/// `courierBaseUrlProblem`: blank is fine; otherwise https, no port or login, on the domain.
fn base_url_ok(raw: Option<&str>, domain: &str) -> bool {
    base_url_in(raw, &[domain])
}

/// `courierBaseUrlProblem(raw, domains)`: blank, or https on one of the domains.
fn base_url_in(raw: Option<&str>, domains: &[&str]) -> bool {
    let Some(v) = raw.map(str::trim).filter(|v| !v.is_empty()) else { return true };
    let Ok(u) = reqwest::Url::parse(v) else { return false };
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() || u.port().is_some() {
        return false;
    }
    let host = u.host_str().unwrap_or("").to_lowercase();
    domains.iter().any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}

fn email_ok(v: Option<&str>) -> bool {
    let re = regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]+$").unwrap();
    v.map(str::trim).is_some_and(|e| !e.is_empty() && re.is_match(e))
}

fn trimmed(cfg: &Map<String, Json>, k: &str) -> Option<String> {
    cfg.get(k).and_then(Json::as_str).map(str::trim).filter(|v| !v.is_empty()).map(String::from)
}

fn raw<'a>(cfg: &'a Map<String, Json>, k: &str) -> Option<&'a str> {
    cfg.get(k).and_then(Json::as_str)
}

fn base_of(cfg: &Map<String, Json>, default: &str) -> String {
    trimmed(cfg, "baseUrl").unwrap_or_else(|| default.to_string()).trim_end_matches('/').to_string()
}

// ---- the providers ------------------------------------------------------------------------------

pub enum Kind {
    Fake,
    Delhivery { token: String },
    Rapidshyp { key: String },
    Shiprocket { email: String, password: String, token: Option<String> },
    Shipway { auth: String },
    Xpressbees { email: String, password: String, token: Option<String> },
    Bluedart { client_id: String, client_secret: String, login_id: String, licence_key: String, token: Option<String> },
    Dtdc { username: Option<String>, password: Option<String>, token: Option<String> },
    Ekart,
    Shadowfax { token: String },
    DhlExpress { auth: String },
    Fedex { client_id: String, client_secret: String, token: Option<String> },
    Shipglobal { auth: String },
}

/// One store's connected courier, built from its saved (decrypted) settings.
pub struct Provider {
    pub id: String,
    pub label: &'static str,
    base: String,
    kind: Kind,
}

/// The plugin that brings each courier (registry: tools/registry.ts' SHIPPING table), its label,
/// and whether this build tracks it.
pub fn plugin_of(id: &str) -> Option<(&'static str, &'static str, bool)> {
    Some(match id {
        "fake" => ("core", "Demo courier (no account needed)", true),
        "delhivery" => ("delhivery", "Delhivery", true),
        "shiprocket" => ("shiprocket", "Shiprocket", true),
        "rapidshyp" => ("rapidshyp", "RapidShyp", true),
        "shipway" => ("shipway", "Shipway", true),
        "xpressbees" => ("xpressbees", "Xpressbees", true),
        "bluedart" => ("bluedart", "Blue Dart", true),
        "dtdc" => ("dtdc", "DTDC", true),
        // Tracks by hand (`tracksManually`): the tracker never asks it.
        "india-post" => ("india-post", "India Post", false),
        "ekart" => ("ekart", "Ekart", true),
        "shadowfax" => ("shadowfax", "Shadowfax", true),
        "dhl-express" => ("dhl-express", "DHL Express", true),
        "fedex" => ("fedex", "FedEx", true),
        "shipglobal" => ("shipglobal", "ShipGlobal", true),
        _ => return None,
    })
}

/// `registry.create(id, config)` for a ported courier: None when its saved settings fail the
/// courier's own check (the TS tracker never builds it then).
pub fn create(id: &str, cfg: &Map<String, Json>) -> Option<Provider> {
    let (_, label, _) = plugin_of(id)?;
    let kind = match id {
        "fake" => Kind::Fake,
        "delhivery" => {
            let ok = trimmed(cfg, "apiToken").is_some()
                && trimmed(cfg, "clientName").is_some()
                && trimmed(cfg, "pickupLocationName").is_some()
                && valid_pincode(raw(cfg, "originPincode").map(str::trim))
                && base_url_ok(raw(cfg, "baseUrl"), "delhivery.com");
            if !ok {
                return None;
            }
            Kind::Delhivery { token: trimmed(cfg, "apiToken")? }
        }
        "rapidshyp" => {
            let ok = trimmed(cfg, "apiKey").is_some()
                && trimmed(cfg, "storeName").is_some()
                && trimmed(cfg, "pickupAddressName").is_some()
                && valid_pincode(raw(cfg, "originPincode").map(str::trim))
                && base_url_ok(raw(cfg, "baseUrl"), "rapidshyp.com");
            if !ok {
                return None;
            }
            // Kept as typed (not trimmed), as the factory does.
            Kind::Rapidshyp { key: raw(cfg, "apiKey")?.to_string() }
        }
        "shiprocket" => {
            let ok = email_ok(raw(cfg, "email"))
                && trimmed(cfg, "password").is_some()
                && trimmed(cfg, "pickupLocationName").is_some()
                && valid_pincode(raw(cfg, "originPincode").map(str::trim))
                && base_url_ok(raw(cfg, "baseUrl"), "shiprocket.in");
            if !ok {
                return None;
            }
            Kind::Shiprocket { email: trimmed(cfg, "email")?, password: raw(cfg, "password")?.to_string(), token: None }
        }
        "shipway" => {
            let digits = |k: &str| raw(cfg, k).map(str::trim).is_some_and(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()));
            let shipway_email = regex::Regex::new(r"^\S+@\S+\.\S+$").unwrap();
            let ok = shipway_email.is_match(raw(cfg, "email").map(str::trim).unwrap_or(""))
                && trimmed(cfg, "licenseKey").is_some()
                && digits("warehouseId")
                && (trimmed(cfg, "returnWarehouseId").is_none() || digits("returnWarehouseId"))
                && (trimmed(cfg, "returnReasonId").is_none() || digits("returnReasonId"))
                && valid_pincode(raw(cfg, "originPincode").map(str::trim))
                && base_url_ok(raw(cfg, "baseUrl"), "shipway.com");
            if !ok {
                return None;
            }
            let pair = format!("{}:{}", trimmed(cfg, "email")?, trimmed(cfg, "licenseKey")?);
            Kind::Shipway { auth: format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(pair)) }
        }
        "xpressbees" => {
            let ok = email_ok(raw(cfg, "email"))
                && trimmed(cfg, "password").is_some()
                && trimmed(cfg, "warehouseName").is_some()
                && valid_pincode(raw(cfg, "originPincode").map(str::trim))
                && base_url_ok(raw(cfg, "baseUrl"), "xpressbees.com");
            if !ok {
                return None;
            }
            Kind::Xpressbees { email: trimmed(cfg, "email")?, password: raw(cfg, "password")?.to_string(), token: None }
        }
        other => more::create(other, cfg)?,
    };
    let base = match id {
        "delhivery" => base_of(cfg, "https://track.delhivery.com"),
        "rapidshyp" => base_of(cfg, "https://api.rapidshyp.com"),
        "shiprocket" => base_of(cfg, "https://apiv2.shiprocket.in/v1/external"),
        "shipway" => base_of(cfg, "https://app.shipway.com/api"),
        "xpressbees" => base_of(cfg, "https://shipment.xpressbees.com/api"),
        other => more::base(other, cfg),
    };
    Some(Provider { id: id.to_string(), label, base, kind })
}

/// Delhivery's `trackBatchSize` 50, Shipway's 100.
pub const DELHIVERY_TRACK_BATCH: usize = 50;
pub const SHIPWAY_TRACK_BATCH: usize = 100;

impl Provider {
    /// Shiprocket's `getJson(path)` (courier-charges: `billedCharges`): logs in once per
    /// provider, then a GET on the API base. Err for any other courier.
    pub async fn shiprocket_get(&mut self, http: &reqwest::Client, path: &str) -> R<Json> {
        let base = self.base.clone();
        let Kind::Shiprocket { email, password, token } = &mut self.kind else { return Err(err("not Shiprocket")) };
        if token.is_none() {
            let headers = [("Content-Type", "application/json".to_string()), ("Accept", "application/json".to_string())];
            let body = json!({ "email": email, "password": password }).to_string();
            let out = call(http, "shiprocket", "POST", &format!("{base}/auth/login"), &headers, Some(body)).await?;
            match s(&out, "token").filter(|t| !t.is_empty()) {
                Some(t) => *token = Some(t.to_string()),
                None => {
                    let words = s(&out, "message").filter(|m| !m.is_empty()).unwrap_or("Shiprocket did not return a token.").to_string();
                    return Err(CourierErr { no_record: false, auth: true, message: words });
                }
            }
        }
        let headers = [("Authorization", format!("Bearer {}", token.as_deref().unwrap_or(""))), ("Accept", "application/json".to_string())];
        call(http, "shiprocket", "GET", &format!("{base}{path}"), &headers, None).await
    }

    /// `trackMany` and its batch size, for the couriers that have it.
    pub fn track_batch(&self) -> Option<usize> {
        match self.kind {
            Kind::Delhivery { .. } => Some(DELHIVERY_TRACK_BATCH),
            Kind::Shipway { .. } => Some(SHIPWAY_TRACK_BATCH),
            _ => None,
        }
    }

    /// `trackMany`: every asked waybill, None for one the courier did not answer for.
    pub async fn track_many(&mut self, http: &reqwest::Client, waybills: &[String]) -> R<Vec<(String, Option<Tracking>)>> {
        match &self.kind {
            Kind::Delhivery { token } => {
                let mut unique: Vec<String> = Vec::new();
                for w in waybills.iter().filter(|w| !w.trim().is_empty()) {
                    if !unique.contains(w) {
                        unique.push(w.clone());
                    }
                }
                let mut out: Vec<(String, Option<Tracking>)> = unique.iter().map(|w| (w.clone(), None)).collect();
                let headers = [("Authorization", format!("Token {token}")), ("Accept", "application/json".to_string())];
                for batch in unique.chunks(DELHIVERY_TRACK_BATCH) {
                    let q = batch.iter().map(|w| encode_uri_component(w)).collect::<Vec<_>>().join(",");
                    let data = call(http, "delhivery", "GET", &format!("{}/api/v1/packages/json/?waybill={q}", self.base), &headers, None).await?;
                    for item in data.get("ShipmentData").and_then(Json::as_array).into_iter().flatten() {
                        let Some(shipment) = item.get("Shipment").filter(|s| truthy(Some(s))) else { continue };
                        let awb = match shipment.get("AWB") {
                            Some(Json::Null) | None => (batch.len() == 1).then(|| batch[0].clone()),
                            Some(Json::String(a)) => Some(a.clone()),
                            Some(_) => None,
                        };
                        let Some(awb) = awb.filter(|a| !a.is_empty()) else { continue };
                        if let Some(slot) = out.iter_mut().find(|(w, _)| *w == awb) {
                            slot.1 = Some(delhivery_tracking(&awb, shipment));
                        }
                    }
                }
                Ok(out)
            }
            Kind::Shipway { auth } => {
                let mut out: Vec<(String, Option<Tracking>)> = waybills.iter().map(|w| (w.clone(), None)).collect();
                if waybills.is_empty() {
                    return Ok(out);
                }
                let qs = format!("awb_numbers={}&tracking_history=1", form_encode(&waybills.join(",")));
                let headers = [("Authorization", auth.clone()), ("Accept", "application/json".to_string())];
                let data = call(http, "shipway", "GET", &format!("{}/tracking?{qs}", self.base), &headers, None).await?;
                let rows: Vec<Json> = match data {
                    Json::Array(a) => a,
                    other => vec![other],
                };
                for row in &rows {
                    if let Some(t) = shipway_tracking(row) {
                        for slot in out.iter_mut().filter(|(w, _)| *w == t.waybill) {
                            slot.1 = Some(t.clone());
                        }
                    }
                }
                Ok(out)
            }
            _ => Err(err("no batched tracking")),
        }
    }

    /// `track(waybill)` for the couriers asked one parcel at a time.
    pub async fn track(&mut self, http: &reqwest::Client, waybill: &str) -> R<Tracking> {
        let base = self.base.clone();
        match &mut self.kind {
            Kind::Fake => {
                // A fresh demo courier knows no parcel: it reads "Label created" as of now.
                let now = iso_ms(super::dates::demo_now());
                Ok(Tracking {
                    waybill: waybill.to_string(),
                    status: "created",
                    events: vec![Event { at: now, status: "created", description: "Demo courier: created".into(), location: None }],
                    tracking_url: None,
                    expected_date: None,
                })
            }
            Kind::Rapidshyp { key } => {
                let headers = [
                    ("Content-Type", "application/json".to_string()),
                    ("Accept", "application/json".to_string()),
                    ("rapidshyp-token", key.clone()),
                ];
                let body = json!({ "awb": waybill }).to_string();
                let data = call(http, "rapidshyp", "POST", &format!("{base}/rapidshyp/apis/v1/track_order"), &headers, Some(body)).await?;
                rapidshyp_tracking(waybill, &data)
            }
            Kind::Shiprocket { email, password, token } => {
                if token.is_none() {
                    let headers = [("Content-Type", "application/json".to_string()), ("Accept", "application/json".to_string())];
                    let body = json!({ "email": email, "password": password }).to_string();
                    let out = call(http, "shiprocket", "POST", &format!("{base}/auth/login"), &headers, Some(body)).await?;
                    match s(&out, "token").filter(|t| !t.is_empty()) {
                        Some(t) => *token = Some(t.to_string()),
                        None => return Err(CourierErr { no_record: false, auth: true, message: "Shiprocket did not return a token.".into() }),
                    }
                }
                let headers = [("Authorization", format!("Bearer {}", token.as_deref().unwrap_or(""))), ("Accept", "application/json".to_string())];
                let data = call(http, "shiprocket", "GET", &format!("{base}/courier/track/awb/{}", encode_uri_component(waybill)), &headers, None).await?;
                shiprocket_tracking(waybill, &data)
            }
            Kind::Xpressbees { email, password, token } => {
                let path = format!("{base}/shipments2/track/{}", encode_uri_component(waybill));
                let get = |t: String| {
                    let path = path.clone();
                    async move {
                        let headers = [("Authorization", format!("Bearer {t}")), ("Accept", "application/json".to_string())];
                        call(http, "xpressbees", "GET", &path, &headers, None).await
                    }
                };
                // `LoginTokenCache.withToken`: one fresh login after an auth refusal.
                if token.is_none() {
                    *token = Some(xpressbees_login(http, &base, email, password).await?);
                }
                let data = match get(token.clone().unwrap_or_default()).await {
                    Err(e) if e.auth => {
                        *token = None;
                        let t = xpressbees_login(http, &base, email, password).await?;
                        *token = Some(t.clone());
                        get(t).await?
                    }
                    other => other?,
                };
                xpressbees_tracking(waybill, &data)
            }
            Kind::Bluedart { .. } | Kind::Dtdc { .. } | Kind::Ekart | Kind::Shadowfax { .. } | Kind::DhlExpress { .. } | Kind::Fedex { .. } | Kind::Shipglobal { .. } => {
                more::track(http, &base, &mut self.kind, waybill).await
            }
            Kind::Delhivery { .. } | Kind::Shipway { .. } => {
                let found = self.track_many(http, &[waybill.to_string()]).await?.into_iter().find(|(w, _)| w == waybill).and_then(|(_, t)| t);
                found.ok_or_else(|| err("The courier has no record of this waybill."))
            }
        }
    }
}

/// Xpressbees `/users/login`: the token, or an auth error.
async fn xpressbees_login(http: &reqwest::Client, base: &str, email: &str, password: &str) -> R<String> {
    let headers = [("Content-Type", "application/json".to_string()), ("Accept", "application/json".to_string())];
    let body = json!({ "email": email, "password": password }).to_string();
    let out = call(http, "xpressbees", "POST", &format!("{base}/users/login"), &headers, Some(body)).await?;
    match (truthy(out.get("status")), s(&out, "data").filter(|t| !t.is_empty())) {
        (true, Some(t)) => Ok(t.to_string()),
        _ => Err(CourierErr { no_record: false, auth: true, message: "Xpressbees did not return a token.".into() }),
    }
}

// ---- Delhivery (packages/shipping-delhivery/src/tracking.ts) ------------------------------------

/// `mapDelhiveryStatus`.
pub fn map_delhivery(status_type: Option<&str>, status: Option<&str>) -> &'static str {
    let t = status_type.unwrap_or("").to_uppercase();
    let text = status.unwrap_or("").to_lowercase();
    let lost = regex::Regex::new(r"\blost\b").unwrap();
    if t == "LT" || lost.is_match(&text) {
        return "lost";
    }
    if t == "DL" || text.contains("delivered") {
        return "delivered";
    }
    if t == "RT" || text.starts_with("rto") || text.contains("returned") {
        return "rto";
    }
    if t == "CN" || text.contains("cancel") {
        return "cancelled";
    }
    if text.contains("dispatched") || text.contains("out for delivery") {
        return "out_for_delivery";
    }
    if t == "PP" || text.contains("manifested") || text == "not picked" {
        return "created";
    }
    if text.contains("picked") || text.contains("pickup") {
        return "picked_up";
    }
    "in_transit"
}

fn delhivery_tracking(waybill: &str, shipment: &Json) -> Tracking {
    let mut events: Vec<Event> = shipment
        .get("Scans")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(|sc| sc.get("ScanDetail").filter(|d| truthy(Some(d))))
        .map(|d| Event {
            at: courier_time_to_iso(s(d, "ScanDateTime")).unwrap_or_else(|| EPOCH.into()),
            status: map_delhivery(s(d, "ScanType"), s(d, "Scan")),
            description: or_str(&[s(d, "Instructions"), s(d, "Scan")]),
            location: d.get("ScannedLocation").cloned(),
        })
        .collect();
    sort_events(&mut events);
    let st = shipment.get("Status");
    Tracking {
        waybill: waybill.to_string(),
        status: map_delhivery(st.and_then(|x| s(x, "StatusType")), st.and_then(|x| s(x, "Status"))),
        events,
        tracking_url: Some(json!(format!("https://www.delhivery.com/track/package/{}", encode_uri_component(waybill)))),
        expected_date: s(shipment, "ExpectedDeliveryDate").map(first10),
    }
}

// ---- RapidShyp (packages/shipping-rapidshyp/src/{track,status}.ts) ------------------------------

/// `mapRapidshypStatus`.
pub fn map_rapidshyp(code: Option<&str>, shipment_status: Option<&str>) -> &'static str {
    let c = code.unwrap_or("").to_uppercase();
    if c == "DEL" {
        return "delivered";
    }
    if c.starts_with("RTO") {
        return "rto";
    }
    if c == "CAN" {
        return "cancelled";
    }
    if c == "OFD" {
        return "out_for_delivery";
    }
    if c == "PUC" {
        return "picked_up";
    }
    if ["SCB", "PSH", "OFP", "PUE", "PCN"].contains(&c.as_str()) {
        return "created";
    }
    if ["SPD", "INT", "RAD", "DED", "UND", "ONH", "LST", "DMG", "MSR", "DPO"].contains(&c.as_str()) {
        return "in_transit";
    }
    let st = shipment_status.unwrap_or("").to_uppercase();
    if regex::Regex::new(r"UNDELIVERED|NOT[\s_]DELIVERED").unwrap().is_match(&st) {
        return "in_transit";
    }
    if st.contains("DELIVERED") {
        return "delivered";
    }
    if st.contains("RTO") {
        return "rto";
    }
    if st.contains("CANCEL") {
        return "cancelled";
    }
    if st.contains("READY_TO_SHIP") || st.contains("ASSIGNED") || st.contains("MANIFEST") {
        return "created";
    }
    "in_transit"
}

/// `a ?? b` over string-or-null fields.
fn nn<'a>(v: &'a Json, a: &str, b: &str) -> Option<&'a str> {
    match v.get(a) {
        None | Some(Json::Null) => s(v, b),
        Some(x) => x.as_str(),
    }
}

fn rapidshyp_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let detail = data
        .get("records")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .flat_map(|r| r.get("shipment_details").and_then(Json::as_array).cloned().unwrap_or_default())
        .find(|d| !truthy(d.get("awb")) || s(d, "awb") == Some(waybill));
    let Some(detail) = detail.filter(|_| truthy(data.get("success"))) else {
        return Err(CourierErr { no_record: true, auth: false, message: "RapidShyp has no record of this AWB.".into() });
    };
    let shipment_status = s(&detail, "shipment_status");
    let status = map_rapidshyp(s(&detail, "current_tracking_status_code"), shipment_status);
    let mut events: Vec<Event> = detail
        .get("track_scans")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(|sc| {
            let at = courier_time_to_iso(nn(sc, "scan_datetime", "date"))?;
            let code = nn(sc, "rapidshyp_status_code", "status_code");
            let location = nn(sc, "scan_location", "location").filter(|l| !l.is_empty());
            Some(Event {
                at,
                status: map_rapidshyp(code, shipment_status),
                description: or_str(&[s(sc, "scan"), s(sc, "status_description"), code]),
                location: location.map(Json::from),
            })
        })
        .collect();
    if events.is_empty() {
        let at = courier_time_to_iso(s(&detail, "current_status_date")).unwrap_or_else(|| iso_ms(js_now()));
        events.push(Event { at, status, description: or_str(&[s(&detail, "current_tracking_status_desc"), shipment_status]), location: None });
    }
    sort_events(&mut events);
    let raw_edd = s(&detail, "current_courier_edd");
    let edd = courier_time_to_iso(raw_edd);
    let expected = edd.as_deref().or(raw_edd).and_then(calendar_day_of);
    Ok(Tracking { waybill: waybill.to_string(), status, events, tracking_url: None, expected_date: expected })
}

// ---- Shiprocket (packages/shipping-shiprocket/src/shiprocket.ts) --------------------------------

/// `mapShiprocketStatus`.
pub fn map_shiprocket(status: Option<&str>) -> &'static str {
    let text = status.unwrap_or("").to_lowercase();
    if regex::Regex::new(r"\blost\b").unwrap().is_match(&text) {
        return "lost";
    }
    // Before "delivered": "RTO Delivered" is a return, "UNDELIVERED" a failed attempt (NDR).
    // "rto" only as a word ("RTO Initiated", "rto_ofd"), never inside another word.
    if regex::Regex::new(r"(^|[^a-z0-9])rto([^a-z0-9]|$)").unwrap().is_match(&text) || text.contains("returned") {
        return "rto";
    }
    if text.contains("undelivered") || text.contains("not delivered") {
        return "in_transit";
    }
    if text.contains("delivered") {
        return "delivered";
    }
    if text.contains("cancel") {
        return "cancelled";
    }
    if text.contains("out for delivery") {
        return "out_for_delivery";
    }
    if text.contains("pickup generated") || text.contains("manifest") || text.contains("label") {
        return "created";
    }
    if text.contains("picked up") || text.contains("pickup complete") {
        return "picked_up";
    }
    "in_transit"
}

/// `trackingDataOf`: GET /courier/track/awb/{awb} puts `tracking_data` at the top level; only the
/// bulk endpoint keys it by AWB, still read as a fallback (`data[waybill]`, then the first value).
fn shiprocket_tracking_data<'a>(data: &'a Json, waybill: &str) -> Option<&'a Json> {
    let of = |v: Option<&'a Json>| v.filter(|v| v.is_object()).and_then(|v| v.get("tracking_data"));
    let o = data.as_object()?;
    [o.get("tracking_data"), of(o.get(waybill)), of(o.values().next())]
        .into_iter()
        .flatten()
        .find(|v| !v.is_null())
        .filter(|v| v.is_object() || v.is_array())
}

fn shiprocket_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let Some(entry) = shiprocket_tracking_data(data, waybill) else { return Err(err("Shiprocket has no record of this AWB.")) };
    let scans = entry.get("shipment_track_activities").and_then(Json::as_array);
    let has_scans = scans.is_some_and(|a| !a.is_empty());
    let no_track = entry.get("track_status").and_then(Json::as_f64) == Some(0.0);
    if no_track || (!has_scans && truthy(entry.get("error"))) {
        // "Aahh! There is no activities found in our DB..." or "Ohh! AWB has been cancelled."
        let said = s(entry, "error").map(str::trim).unwrap_or("");
        let message = if said.is_empty() {
            "Shiprocket has no tracking scans for this AWB yet.".to_string()
        } else if said.encode_utf16().count() > 200 {
            format!("{}\u{2026}", String::from_utf16_lossy(&said.encode_utf16().take(199).collect::<Vec<u16>>()))
        } else {
            said.to_string()
        };
        return Err(err(message));
    }
    let mut events: Vec<Event> = scans
        .into_iter()
        .flatten()
        .map(|a| {
            // Shiprocket's own word for the scan; `status` is often a courier code.
            let label = s(a, "sr-status-label").filter(|l| !l.is_empty() && *l != "NA");
            Event {
                at: courier_time_to_iso(s(a, "date")).unwrap_or_else(|| EPOCH.into()),
                status: map_shiprocket(label.or(s(a, "status"))),
                description: or_str(&[s(a, "activity"), s(a, "status")]),
                location: a.get("location").cloned(),
            }
        })
        .collect();
    sort_events(&mut events);
    // `current_status` lives on `shipment_track[0]`; tracking_data's own is the fallback.
    let first = entry.get("shipment_track").and_then(Json::as_array).and_then(|a| a.first());
    let current = first.and_then(|f| s(f, "current_status")).filter(|c| !c.is_empty()).or(s(entry, "current_status"));
    Ok(Tracking {
        waybill: waybill.to_string(),
        status: map_shiprocket(current),
        events,
        tracking_url: entry.get("track_url").cloned(),
        expected_date: s(entry, "etd").map(first10),
    })
}

// ---- Shipway (packages/shipping-shipway/src/mapping.ts) -----------------------------------------

/// `knownShipwayStatus`.
fn known_shipway(code: Option<&str>) -> Option<&'static str> {
    let c = code.unwrap_or("").trim().to_uppercase();
    let c = c.as_str();
    Some(match c {
        "DEL" | "RDEL" => "delivered",
        "OFD" | "OOD" => "out_for_delivery",
        _ if c == "RTO" || c == "RTD" || c.starts_with("RTO") => "rto",
        "CAN" | "RCAN" => "cancelled",
        "RPKP" | "PKP" => "picked_up",
        "SCH" | "NFI" | "NFIDS" | "PKF" | "PCAN" | "RSCH" | "ROOP" | "RPSH" | "RSMD" | "RPF" => "created",
        "INT" | "UND" => "in_transit",
        _ => return None,
    })
}

/// `scanStatus`.
fn shipway_scan(text: Option<&str>, fallback: &'static str) -> &'static str {
    let t = text.unwrap_or("").to_lowercase();
    let m = |p: &str| regex::Regex::new(p).unwrap().is_match(&t);
    if m(r"undelivered|not delivered|attempt") {
        return "in_transit";
    }
    if m(r"\brto\b|return(ed)? to (origin|shipper|seller)") {
        return "rto";
    }
    if m(r"out for delivery") {
        return "out_for_delivery";
    }
    if m(r"delivered") {
        return "delivered";
    }
    if m(r"picked up|pickup done|shipment picked") {
        return "picked_up";
    }
    if m(r"cancel") {
        return "cancelled";
    }
    if m(r"booked|manifest|pickup scheduled|pending") {
        return "created";
    }
    if fallback == "created" { "created" } else { "in_transit" }
}

/// `readTracking`: one row, or None when Shipway has no record of the AWB.
fn shipway_tracking(row: &Json) -> Option<Tracking> {
    let details = row.get("tracking_details").filter(|d| truthy(Some(d)))?;
    let waybill = match row.get("awb") {
        Some(Json::String(a)) => a.clone(),
        Some(Json::Number(n)) => n.to_string(),
        _ => String::new(),
    };
    if truthy(row.get("error")) || waybill.is_empty() {
        return None;
    }
    let known = known_shipway(s(details, "shipment_status"));
    let status = known.unwrap_or("in_transit");
    let mut events: Vec<Event> = details
        .get("tracking_history")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(|h| {
            let at = courier_time_to_iso(s(h, "timestamp"))?;
            let description = [s(h, "status"), s(h, "remarks")].into_iter().flatten().filter(|p| !p.trim().is_empty()).collect::<Vec<_>>().join(" - ");
            Some(Event {
                at,
                status: shipway_scan(s(h, "status"), status),
                description: if description.is_empty() { "Scan".into() } else { description },
                location: s(h, "location").map(str::trim).filter(|l| !l.is_empty()).map(Json::from),
            })
        })
        .collect();
    sort_events(&mut events);
    let latest = if known.is_some() { status } else { events.last().map(|e| e.status).unwrap_or(status) };
    Some(Tracking { waybill, status: latest, events, tracking_url: s(details, "track_url").filter(|u| !u.is_empty()).map(Json::from), expected_date: None })
}

// ---- Xpressbees (packages/shipping-xpressbees/src/mapping.ts) -----------------------------------

/// `mapXpressbeesStatus`.
pub fn map_xpressbees(code: Option<&str>, status: Option<&str>) -> &'static str {
    let c = code.unwrap_or("").to_uppercase();
    let c = c.trim();
    if c == "DL" {
        return "delivered";
    }
    if c.starts_with("RT") {
        return "rto";
    }
    if c == "CAN" || c.starts_with("CANCEL") {
        return "cancelled";
    }
    if c == "OFD" || c == "FD" {
        return "out_for_delivery";
    }
    if c == "PU" {
        return "picked_up";
    }
    if c == "PP" || c == "MAN" || c == "OFP" {
        return "created";
    }
    if ["IT", "EX", "UD", "NDR", "LT", "DG"].contains(&c) {
        return "in_transit";
    }
    let st = regex::Regex::new(r"[\s-]+").unwrap().replace_all(&status.unwrap_or("").to_lowercase(), "_").to_string();
    if st.starts_with("rto") || st.contains("return") {
        return "rto";
    }
    if st.contains("undelivered") || st == "ndr" || st.contains("exception") {
        return "in_transit";
    }
    if st.contains("out_for_delivery") {
        return "out_for_delivery";
    }
    if st.contains("delivered") {
        return "delivered";
    }
    if st.contains("cancel") {
        return "cancelled";
    }
    if st.contains("picked") {
        return "picked_up";
    }
    if ["booked", "pending_pickup", "manifested", "created", "new"].contains(&st.as_str()) {
        return "created";
    }
    "in_transit"
}

/// `scanDescription`.
fn xpressbees_description(code: Option<&str>, message: Option<&str>) -> String {
    let text = or_str(&[message, code]);
    let attempt = ["UD", "EX", "NDR"].contains(&code.unwrap_or("").to_uppercase().trim());
    if attempt && !regex::Regex::new(r"(?i)undeliver|ndr").unwrap().is_match(&text) {
        format!("Undelivered: {text}")
    } else {
        text
    }
}

/// `xpressbeesTime`: "YYYY-MM-DD HH:mm" is India time; anything else as the clock reads it.
fn xpressbees_time(raw: Option<&str>) -> String {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return EPOCH.into() };
    if regex::Regex::new(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}").unwrap().is_match(raw) {
        let iso = format!("{}+05:30", raw.replacen(' ', "T", 1));
        return courier_time_to_iso(Some(&iso)).unwrap_or_else(|| EPOCH.into());
    }
    courier_time_to_iso(Some(raw)).unwrap_or_else(|| EPOCH.into())
}

fn xpressbees_tracking(waybill: &str, data: &Json) -> R<Tracking> {
    let d = data.get("data").filter(|d| truthy(Some(d)));
    let Some(d) = d.filter(|_| truthy(data.get("status"))) else { return Err(err("Xpressbees has no record of this AWB.")) };
    let mut events: Vec<Event> = d
        .get("history")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .map(|h| Event {
            at: xpressbees_time(s(h, "event_time")),
            status: map_xpressbees(s(h, "status_code"), None),
            description: xpressbees_description(s(h, "status_code"), s(h, "message")),
            location: s(h, "location").filter(|l| !l.is_empty()).map(Json::from),
        })
        .collect();
    sort_events(&mut events);
    let coarse = map_xpressbees(None, s(d, "status"));
    let status = if ["cancelled", "delivered", "rto"].contains(&coarse) { coarse } else { events.last().map(|e| e.status).unwrap_or(coarse) };
    Ok(Tracking { waybill: waybill.to_string(), status, events, tracking_url: None, expected_date: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_js() {
        assert_eq!(encode_uri_component("a b/c,d"), "a%20b%2Fc%2Cd");
        assert_eq!(form_encode("a b,c"), "a+b%2Cc");
    }

    #[test]
    fn statuses() {
        assert_eq!(map_delhivery(Some("UD"), Some("Dispatched")), "out_for_delivery");
        assert_eq!(map_rapidshyp(None, Some("UNDELIVERED")), "in_transit");
        assert_eq!(map_shiprocket(Some("Shipment Lost")), "lost");
        assert_eq!(map_xpressbees(None, Some("out for delivery")), "out_for_delivery");
        assert_eq!(known_shipway(Some(" rto-int ")), Some("rto"));
    }

    #[test]
    fn shiprocket_reads_the_documented_top_level_shape() {
        let data = serde_json::json!({ "tracking_data": {
            "track_status": 1,
            "shipment_track": [{ "awb_code": "141123221084922", "current_status": "Delivered" }],
            "shipment_track_activities": [
                { "date": "2026-12-31 11:37:00", "status": "000-T-DL", "activity": "SHIPMENT DELIVERED", "sr-status-label": "DELIVERED" },
                { "date": "2026-12-30 20:28:00", "status": "015-S-PU", "activity": "PICKUP DONE", "sr-status-label": "PICKED UP" },
                { "date": "2026-12-30 19:00:00", "status": "X", "activity": "Manifested", "sr-status-label": "NA" }
            ]
        }});
        let t = shiprocket_tracking("141123221084922", &data).unwrap();
        assert_eq!(t.status, "delivered");
        assert_eq!(t.events.iter().map(|e| e.status).collect::<Vec<_>>(), ["in_transit", "picked_up", "delivered"]);
        // The bulk endpoint's AWB-keyed shape still reads.
        let keyed = serde_json::json!({ "SR1": { "tracking_data": { "current_status": "Out For Delivery", "shipment_track_activities": [] } } });
        assert_eq!(shiprocket_tracking("SR1", &keyed).unwrap().status, "out_for_delivery");
    }

    #[test]
    fn shiprocket_returns_and_failed_attempts_before_delivered() {
        for t in ["RTO Delivered", "RTO DELIVERED", "RTO INITIATED", "RTO In Transit", "rto_ofd", "Returned"] {
            assert_eq!(map_shiprocket(Some(t)), "rto", "{t}");
        }
        for t in ["UNDELIVERED", "Undelivered", "Not Delivered", "Reached Sorto Hub"] {
            assert_eq!(map_shiprocket(Some(t)), "in_transit", "{t}");
        }
        assert_eq!(map_shiprocket(Some("Delivered")), "delivered");
        assert_eq!(map_shiprocket(Some("DELIVERED")), "delivered");
    }

    #[test]
    fn shiprocket_no_scans_passes_on_its_words() {
        let msg = |d: serde_json::Value| shiprocket_tracking("SR1", &d).unwrap_err().message;
        assert_eq!(msg(serde_json::json!({ "tracking_data": { "track_status": 0, "error": "Ohh! AWB has been cancelled." } })), "Ohh! AWB has been cancelled.");
        assert_eq!(msg(serde_json::json!({ "tracking_data": { "track_status": 0 } })), "Shiprocket has no tracking scans for this AWB yet.");
        assert_eq!(msg(serde_json::json!({ "tracking_data": { "track_status": 0, "error": "x".repeat(500) } })).chars().count(), 200);
        assert_eq!(msg(serde_json::json!({})), "Shiprocket has no record of this AWB.");
        assert_eq!(msg(serde_json::json!({ "tracking_data": null })), "Shiprocket has no record of this AWB.");
    }

    #[test]
    fn base_urls() {
        assert!(base_url_ok(None, "delhivery.com"));
        assert!(base_url_ok(Some("https://staging-express.delhivery.com"), "delhivery.com"));
        assert!(!base_url_ok(Some("http://track.delhivery.com"), "delhivery.com"));
        assert!(!base_url_ok(Some("https://evil.com"), "delhivery.com"));
    }
}
