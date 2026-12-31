//! Courier tracking webhooks in Rust: the worker's `POST /webhooks/shipments/:provider/:storeId`
//! and its neutral alias `/webhooks/shipments/c/:code/:storeId` (apps/worker/src/shipments-webhook.ts
//! + packages/core/src/shipping/webhook.ts) at `/rs/actions/webhooks/shipments/...`. Off: nothing
//! forwards here.
//!
//! Ported: finding the store's connected courier (decrypted settings, each courier's
//! `validateConfig`), every courier's `parseWebhook` that has one (Delhivery, Shiprocket, Shipway,
//! Ekart, Shadowfax, Xpressbees), the `shipment_webhook_event` dedupe, and the "no matching
//! shipment" failure. Not ported: re-reading tracking from the courier (`provider.track`, a courier
//! API call) and `applyTracking`. A call naming a new waybill we hold answers 501 + `x-rs-fallback`
//! with NOTHING written, so the worker handles the whole call.
//!
//! Answers are the worker's: `200 {ok:true, applied:[{waybill, duplicate}]}`, `400 {"ok":false}`
//! for every refusal (wrong token too), `429` past 120 a minute per IP, `500` for a body that is
//! not JSON or settings that cannot be decrypted.
use super::{fallback, fallback_res, json_res, rejected, secrets, store_id, Fallback};
use crate::actions::db::WTx;
use crate::actions::webhooks::safe_equal;
use crate::actions::NEW_ID;
use crate::platform::forward::{self, Check};
use crate::platform::{self, rate_limit};
use crate::webhooks_pay::gw::js_string;
use crate::{text, AnyErr, AppState};
use axum::body::to_bytes;
use axum::extract::{ConnectInfo, Request};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::response::Response;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use uuid::Uuid;

pub const PREFIX: &str = "/rs/actions/webhooks/shipments/";
const MAX_BODY: usize = 1024 * 1024;

/// `COURIER_WEBHOOK_CODES` (packages/core/src/shipping/webhook-path.ts). Permanent, only added to.
const CODES: &[(&str, &str)] = &[("sr", "shiprocket"), ("dl", "delhivery"), ("xb", "xpressbees"), ("ek", "ekart"), ("sf", "shadowfax")];

pub fn is_courier_webhook(path: &str) -> bool {
    path.starts_with(PREFIX)
}

/// Couriers this deployment knows (core plugin's demo courier + the courier apps). Only the ones
/// marked `webhook` have `parseWebhook`; for the rest the worker always refuses (400).
const KNOWN: &[&str] = &[
    "fake", "bluedart", "delhivery", "dhl-express", "dtdc", "ekart", "fedex", "indiapost", "rapidshyp", "shadowfax",
    "shipglobal", "shiprocket", "shipway", "xpressbees",
];

fn not_found() -> Response {
    text(StatusCode::NOT_FOUND, "text/plain", "404 Not Found".into())
}

/// Entry from `webhooks_pay::handle` for `/rs/actions/webhooks/shipments/...`.
pub async fn handle(st: Arc<AppState>, req: Request) -> (Response, Option<Uuid>) {
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    let mut headers = req.headers().clone();
    let rest = req.uri().path()[PREFIX.len()..].to_string();
    let query = req.uri().query().unwrap_or("").to_string();
    let parts: Vec<&str> = rest.split('/').collect();
    // `/c/<code>/<store>` is the alias; `/<provider>/<store>` the named path.
    let (provider_id, store_raw): (Option<String>, String) = match parts[..] {
        ["c", code, s] if !code.is_empty() && !s.is_empty() => {
            (CODES.iter().find(|(c, _)| *c == code).map(|(_, p)| p.to_string()), s.to_string())
        }
        [p, s] if !p.is_empty() && !s.is_empty() => (Some(p.to_string()), s.to_string()),
        _ => return (not_found(), None),
    };
    if req.method() != Method::POST {
        return (not_found(), None);
    }
    let (signed_store, peer) = match forward::check(&st.secret, st.allow_unsigned, &mut headers) {
        Check::Forwarded(f) => (Some(f.store), None),
        Check::Direct => (None, peer),
        Check::Refused => return (text(StatusCode::FORBIDDEN, "text/plain", "Forbidden".into()), None),
    };
    let ip = rate_limit::client_ip(&headers, st.trusted_proxy, peer);
    if let Err(secs) = st.limiter.hit(&format!("ratelimit:shipment-webhook:ip:{ip}"), platform::now_ms()) {
        let mut r = json_res(StatusCode::TOO_MANY_REQUESTS, &json!({ "ok": false, "reason": "rate limited" }));
        r.headers_mut().insert("retry-after", HeaderValue::from_str(&secs.to_string()).unwrap());
        return (r, None);
    }
    // An alias code we never issued: the same generic refusal.
    let Some(provider_id) = provider_id else { return (rejected(), None) };
    let Some(store) = store_id(&store_raw) else { return (rejected(), None) };
    if signed_store.is_some_and(|s| s != store) {
        return (rejected(), None);
    }
    let body = match to_bytes(req.into_body(), MAX_BODY).await {
        Ok(b) => String::from_utf8_lossy(&b).into_owned(),
        Err(_) => return (text(StatusCode::PAYLOAD_TOO_LARGE, "text/plain", "Too large".into()), Some(store)),
    };
    let mut hmap: HashMap<String, String> = HashMap::new();
    for (k, v) in &headers {
        let v = String::from_utf8_lossy(v.as_bytes()).into_owned();
        hmap.entry(k.as_str().to_ascii_lowercase()).and_modify(|e| *e = format!("{e}, {v}")).or_insert(v);
    }
    let q = query_map(&query);
    let work = tokio::spawn(async move { run(&st, store, &provider_id, &body, &hmap, &q).await });
    match work.await {
        Ok(Ok(r)) => (r, Some(store)),
        Ok(Err(e)) => match e.downcast_ref::<Fallback>() {
            Some(f) => (fallback_res(&f.0), Some(store)),
            None => {
                eprintln!("shipment webhook error: {e}");
                (text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal Server Error".into()), Some(store))
            }
        },
        Err(e) => {
            eprintln!("shipment webhook task failed: {e}");
            (text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal Server Error".into()), Some(store))
        }
    }
}

/// Hono's `c.req.query()`: `+` is a space, percent-decoded, the first value of a repeated key.
pub fn query_map(q: &str) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for (k, v) in form_urlencoded::parse(q.as_bytes()) {
        m.entry(k.into_owned()).or_insert_with(|| v.into_owned());
    }
    m
}

async fn run(
    st: &AppState,
    store: Uuid,
    provider_id: &str,
    raw: &str,
    headers: &HashMap<String, String>,
    query: &HashMap<String, String>,
) -> Result<Response, AnyErr> {
    let c = st.pool.get().await?;
    let tx = WTx::begin(&c, store, None).await?;
    match work(&tx, store, provider_id, raw, headers, query, &st.secret).await {
        Ok(Ok(v)) => {
            tx.commit().await?;
            Ok(json_res(StatusCode::OK, &v))
        }
        Ok(Err(why)) => {
            tx.rollback().await;
            eprintln!("shipment webhook rejected store={store} provider={provider_id}: {why}");
            Ok(rejected())
        }
        Err(e) => {
            tx.rollback().await;
            Err(e)
        }
    }
}

/// `Ok(Ok(reply))`, `Ok(Err(refusal reason))`, or a throw (500, or a fallback).
async fn work(
    tx: &WTx<'_>,
    store: Uuid,
    provider_id: &str,
    raw: &str,
    headers: &HashMap<String, String>,
    query: &HashMap<String, String>,
    secret: &str,
) -> Result<Result<Value, String>, AnyErr> {
    let s = tx.query("select shipping, apps from store where id = $1", &[&store]).await?;
    let Some(s) = s.first() else { return Ok(Err("unknown store".into())) };
    let shipping: Value = s.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let apps: Value = s.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
    let installed = super::providers::installed_apps(&apps);
    let settings = parse_settings(&shipping)?;
    // `decryptShippingSettings` opens every stored secret first and throws on one it cannot.
    let mut saved: HashMap<String, HashMap<String, String>> = HashMap::new();
    for (pid, cfg) in &settings.providers {
        let mut m = HashMap::new();
        for (k, v) in cfg {
            let plain = if secrets::is_encrypted(v) { secrets::decrypt(v, secret, &[])? } else { v.clone() };
            m.insert(k.clone(), plain);
        }
        saved.insert(pid.clone(), m);
    }
    // `connectedShippingProviders`: every enabled courier this store's registry has and whose
    // saved config validates (switched-off ones too: parcels already booked keep tracking).
    let in_registry = |id: &str| id == "fake" || installed.iter().any(|i| i == id);
    if !settings.enabled.iter().any(|e| e == provider_id) || !in_registry(provider_id) {
        return Ok(Err("provider not enabled for store".into()));
    }
    if !KNOWN.contains(&provider_id) {
        return Ok(Err("provider not enabled for store".into()));
    }
    let empty = HashMap::new();
    let cfg = saved.get(provider_id).unwrap_or(&empty);
    let Some(courier) = validate(provider_id, cfg) else {
        // Couriers without a webhook are refused either way (`does not support tracking webhooks`).
        return Ok(Err("provider not enabled for store".into()));
    };
    let notices = match parse_webhook(&courier, raw, headers, query) {
        Ok(n) => n,
        Err(Parse::Auth(why)) => return Ok(Err(why)),
        Err(Parse::NoWebhook) => return Ok(Err(format!("{provider_id} does not support tracking webhooks"))),
        Err(Parse::NotJson) => return Err(format!("{provider_id} webhook body was not JSON").into()),
        Err(Parse::Unsure(why)) => return Err(fallback(&why)),
    };
    let mut applied: Vec<Value> = Vec::new();
    for n in notices {
        let inserted = tx
            .query(
                &format!(
                    "insert into shipment_webhook_event (id, store_id, provider, event_id, waybill, payload) values ({NEW_ID}, $1, $2, $3, $4, $5) \
                     on conflict (store_id, provider, event_id) do nothing returning id"
                ),
                &[&store, &provider_id, &n.event_id, &n.waybill, &json!({ "waybill": n.waybill, "eventId": n.event_id })],
            )
            .await?;
        let Some(ins) = inserted.first() else {
            applied.push(json!({ "waybill": n.waybill, "duplicate": true }));
            continue;
        };
        let ev: Uuid = ins.get(0);
        let rows = tx.query("select store_id, provider from shipment where waybill = $1 limit 2", &[&n.waybill]).await?;
        if rows.len() > 1 {
            return Err(fallback("several shipments share the waybill"));
        }
        let ours = rows.first().is_some_and(|r| r.get::<_, Uuid>(0) == store && r.get::<_, String>(1) == provider_id);
        if ours {
            return Err(fallback("tracking is re-read from the courier"));
        }
        tx.execute(
            "update shipment_webhook_event set status = 'failed', error = 'no matching shipment', processed_at = now() where id = $1",
            &[&ev],
        )
        .await?;
        applied.push(json!({ "waybill": n.waybill, "duplicate": false }));
    }
    Ok(Ok(json!({ "ok": true, "applied": applied })))
}

struct Settings {
    enabled: Vec<String>,
    providers: Vec<(String, Vec<(String, String)>)>,
}

/// `parseShippingSettings`: a schema failure anywhere gives the defaults (no courier enabled).
/// The courier fields are checked exactly; for the store-wide policy, rule, boxes and routing
/// as zod checks them.
fn parse_settings(raw: &Value) -> Result<Settings, AnyErr> {
    let none = Settings { enabled: vec![], providers: vec![] };
    let Some(o) = raw.as_object() else { return Ok(none) };
    let strs = |v: &Value| v.as_array().filter(|a| a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty()))).map(|a| a.iter().map(|x| x.as_str().unwrap().to_string()).collect::<Vec<_>>());
    let enabled = match o.get("enabled") {
        None => vec![],
        Some(v) => match strs(v) {
            Some(e) => e,
            None => return Ok(none),
        },
    };
    match o.get("inactive") {
        None => {}
        Some(v) if strs(v).is_some() => {}
        Some(_) => return Ok(none),
    }
    let mut providers = Vec::new();
    match o.get("providers") {
        None => {}
        Some(Value::Object(p)) => {
            for (id, cfg) in p {
                let Some(cfg) = cfg.as_object() else { return Ok(none) };
                let mut kv = Vec::new();
                for (k, v) in cfg {
                    let Some(v) = v.as_str() else { return Ok(none) };
                    kv.push((k.clone(), v.to_string()));
                }
                providers.push((id.clone(), kv));
            }
        }
        Some(_) => return Ok(none),
    }
    if !store_wide_ok(o) {
        return Ok(none);
    }
    Ok(Settings { enabled, providers })
}

/// The rest of `ShippingSettingsSchema` (policy, courier rule, boxes, routing): zod's checks,
/// unknown keys allowed (zod strips them). False means the whole parse fails.
fn store_wide_ok(o: &Map<String, Value>) -> bool {
    let int_in = |v: &Value, lo: f64, hi: f64| v.as_f64().is_some_and(|f| f.fract() == 0.0 && f >= lo && f <= hi);
    let num_in = |v: &Value, lo: f64, hi: f64| v.as_f64().is_some_and(|f| f >= lo && f <= hi);
    let opt = |m: &Map<String, Value>, k: &str, f: &dyn Fn(&Value) -> bool| m.get(k).is_none_or(f);
    let days = |v: &Value, min: usize| v.as_array().is_some_and(|a| a.len() >= min && a.iter().all(|d| int_in(d, 1.0, 7.0)));
    let policy_ok = o.get("policy").is_none_or(|p| {
        let Some(p) = p.as_object() else { return false };
        opt(p, "originPincode", &|v| valid_pincode(v.as_str()))
            && opt(p, "cutoff", &|v| v.as_str().is_some_and(cutoff_ok))
            && opt(p, "timeZone", &Value::is_string)
            && opt(p, "workingDays", &|v| days(v, 1))
            && opt(p, "deliveryDays", &|v| days(v, 0))
            && opt(p, "holidays", &|v| v.as_array().is_some_and(|a| a.iter().all(Value::is_string)))
            && opt(p, "defaultMinTransitDays", &|v| int_in(v, 1.0, 30.0))
            && opt(p, "defaultMaxTransitDays", &|v| int_in(v, 1.0, 30.0))
            && opt(p, "codAllowed", &Value::is_boolean)
            && opt(p, "insuranceThresholdPaise", &|v| int_in(v, 0.0, f64::MAX))
            && opt(p, "insureByDefault", &Value::is_boolean)
            && opt(p, "sendToPanelOnFailure", &Value::is_boolean)
            && opt(p, "lowWalletBalancePaise", &|v| int_in(v, 0.0, f64::MAX))
            && opt(p, "warehouse", &|w| {
                w.as_object().is_some_and(|w| {
                    ["name", "line1", "line2", "city", "state", "phone"].iter().all(|k| w.get(*k).is_none_or(Value::is_string))
                })
            })
    });
    let id_ok = |v: Option<&Value>| v.and_then(Value::as_str).is_some_and(|s| !s.is_empty());
    let rule_ok = o.get("courierRule").is_none_or(|r| match r.get("mode").and_then(Value::as_str) {
        Some("cheapest" | "fastest") => true,
        Some("preferred") => id_ok(r.get("providerId")),
        Some("per_zone") => {
            let zones = r.get("zones").is_none_or(|z| {
                z.as_array().is_some_and(|a| {
                    a.len() <= 40
                        && a.iter().all(|z| {
                            id_ok(z.get("providerId"))
                                && z.get("stateCodes").and_then(Value::as_array).is_some_and(|c| {
                                    !c.is_empty()
                                        && c.iter().all(|s| {
                                            s.as_str().is_some_and(|s| {
                                                let t = s.trim().to_uppercase();
                                                t.len() == 2 && t.bytes().all(|b| b.is_ascii_uppercase())
                                            })
                                        })
                                })
                        })
                })
            });
            let fallback = r.get("fallback").is_none_or(|f| matches!(f.as_str(), Some("cheapest" | "fastest")));
            zones && fallback
        }
        _ => false,
    });
    let boxes_ok = o.get("boxPresets").is_none_or(|b| {
        b.as_array().is_some_and(|a| {
            a.iter().all(|x| {
                let Some(m) = x.as_object() else { return false };
                let name_len = m.get("name").and_then(Value::as_str).map(utf16_len);
                id_ok(m.get("id"))
                    && name_len.is_some_and(|n| (1..=60).contains(&n))
                    && opt(m, "kind", &|k| matches!(k.as_str(), Some("box" | "envelope" | "soft_package")))
                    && ["lengthCm", "widthCm", "heightCm"].iter().all(|k| m.get(*k).is_some_and(|v| num_in(v, 1.0, 200.0)))
                    && m.get("weightGrams").is_some_and(|v| int_in(v, 1.0, 50000.0))
                    && opt(m, "isDefault", &Value::is_boolean)
                    && opt(m, "costPaise", &|v| v.is_null() || int_in(v, 0.0, 1_000_000.0))
            })
        })
    });
    let routing_ok = o.get("routing").is_none_or(|r| r.as_object().is_some_and(|m| opt(m, "maxParcels", &|v| int_in(v, 1.0, 5.0))));
    policy_ok && rule_ok && boxes_ok && routing_ok
}

/// /^\d{1,2}:\d{2}$/
fn cutoff_ok(s: &str) -> bool {
    let Some((h, m)) = s.split_once(':') else { return false };
    (1..=2).contains(&h.len()) && m.len() == 2 && h.bytes().chain(m.bytes()).all(|b| b.is_ascii_digit())
}

/// A connected courier with what its webhook check needs.
#[derive(Debug)]
pub struct Courier {
    pub id: &'static str,
    /// `config.webhookSecret`: trimmed, `undefined` when blank.
    pub webhook_secret: Option<String>,
    pub has_webhook: bool,
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `isValidPincode`: six digits after dropping spaces and hyphens, not starting with 0.
pub fn valid_pincode(v: Option<&str>) -> bool {
    let Some(v) = v else { return false };
    let c: String = v.chars().filter(|ch| !ch.is_whitespace() && *ch != '-').collect();
    c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) && !c.starts_with('0')
}

/// `courierBaseUrlProblem`: blank is fine; otherwise https on the courier's own domain.
pub fn base_url_ok(raw: Option<&str>, domains: &[&str]) -> bool {
    let v = raw.map(str::trim).unwrap_or("");
    if v.is_empty() {
        return true;
    }
    let Ok(u) = url::Url::parse(v) else { return false };
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() || u.port().is_some() {
        return false;
    }
    let host = u.host_str().unwrap_or("").to_ascii_lowercase();
    domains.iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

fn email_ok(v: Option<&str>) -> bool {
    // /^[^\s@]+@[^\s@]+\.[^\s@]+$/ on the trimmed value.
    let Some(v) = v.map(str::trim) else { return false };
    let Some((a, b)) = v.split_once('@') else { return false };
    let plain = |s: &str| !s.is_empty() && !s.chars().any(|c| c.is_whitespace() || c == '@');
    if !plain(a) || b.contains('@') {
        return false;
    }
    // `[^\s@]+\.[^\s@]+` on the part after '@': some '.' with text on both sides.
    b.char_indices().any(|(i, c)| c == '.' && plain(&b[..i]) && plain(&b[i + 1..]))
}

/// Shipway's own email check: /^\S+@\S+\.\S+$/ (may contain more '@').
fn shipway_email_ok(v: &str) -> bool {
    if v.is_empty() || v.chars().any(char::is_whitespace) {
        return false;
    }
    // Some '@' followed later by a '.', each part non-empty.
    v.char_indices().filter(|(_, c)| *c == '@').any(|(i, _)| {
        let rest = &v[i + 1..];
        i > 0 && rest.char_indices().any(|(j, c)| c == '.' && j > 0 && j + 1 < rest.len())
    })
}

fn digits(v: Option<&str>) -> bool {
    let t = v.map(str::trim).unwrap_or("");
    !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit())
}

fn gstin_ok(v: Option<&str>) -> bool {
    let g = v.map(|s| s.trim().to_uppercase()).unwrap_or_default();
    g.is_empty() || (g.len() == 15 && g.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase()))
}

/// Each courier factory's `validateConfig`, kept to whether it passes and the webhook secret.
pub fn validate(id: &str, r: &HashMap<String, String>) -> Option<Courier> {
    let g = |k: &str| r.get(k).map(String::as_str);
    let filled = |k: &str| g(k).is_some_and(|v| !v.trim().is_empty());
    let pin = valid_pincode(g("originPincode").map(str::trim));
    let secret = g("webhookSecret").map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let (ok, id, has_webhook): (bool, &'static str, bool) = match id {
        "delhivery" => (
            filled("apiToken") && filled("clientName") && filled("pickupLocationName") && pin && base_url_ok(g("baseUrl"), &["delhivery.com"]),
            "delhivery",
            true,
        ),
        "shiprocket" => (
            email_ok(g("email")) && filled("password") && filled("pickupLocationName") && pin && base_url_ok(g("baseUrl"), &["shiprocket.in"]),
            "shiprocket",
            true,
        ),
        "shipway" => (
            shipway_email_ok(g("email").map(str::trim).unwrap_or(""))
                && filled("licenseKey")
                && digits(g("warehouseId"))
                && (!filled("returnWarehouseId") || digits(g("returnWarehouseId")))
                && (!filled("returnReasonId") || digits(g("returnReasonId")))
                && pin
                && base_url_ok(g("baseUrl"), &["shipway.com"]),
            "shipway",
            true,
        ),
        "ekart" => (
            filled("clientId")
                && filled("username")
                && filled("password")
                && pin
                && filled("sellerName")
                && filled("sellerAddress")
                && gstin_ok(g("sellerGstin"))
                && secret.as_deref().is_none_or(|s| (6..=30).contains(&utf16_len(s)))
                && base_url_ok(g("baseUrl"), &["ekartlogistics.in"]),
            "ekart",
            true,
        ),
        "shadowfax" => (filled("apiToken") && pin && gstin_ok(g("sellerGstin")) && base_url_ok(g("baseUrl"), &["shadowfax.in"]), "shadowfax", true),
        "xpressbees" => (
            email_ok(g("email")) && filled("password") && filled("warehouseName") && pin && base_url_ok(g("baseUrl"), &["xpressbees.com"]),
            "xpressbees",
            true,
        ),
        _ => return None,
    };
    ok.then_some(Courier { id, webhook_secret: secret, has_webhook })
}

#[derive(Debug, PartialEq)]
pub struct Notice {
    pub waybill: String,
    pub event_id: String,
}

#[derive(Debug, PartialEq)]
pub enum Parse {
    /// `CourierError('auth')`: the worker's 400.
    Auth(String),
    /// `CourierError('bad_response')`: rethrown, the worker's 500.
    NotJson,
    NoWebhook,
    /// Something the port does not decide the same way for sure (hand over).
    Unsure(String),
}

fn nullish(v: Option<&Value>) -> bool {
    matches!(v, None | Some(Value::Null))
}

/// `a ?? b ?? ...` over JSON values.
fn coalesce<'a>(vals: &[Option<&'a Value>]) -> Option<&'a Value> {
    vals.iter().copied().find(|v| !nullish(*v)).flatten()
}

/// `obj?.[k]` for a JSON value: only objects have the keys we read.
fn prop<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    v.and_then(|v| v.as_object()).and_then(|o| o.get(k))
}

fn non_empty_str(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

fn hdr<'a>(h: &'a HashMap<String, String>, k: &str) -> Option<&'a str> {
    h.get(k).map(String::as_str)
}

fn first_header(h: &HashMap<String, String>, names: &[&str]) -> String {
    names.iter().find_map(|n| h.get(*n).map(|v| v.trim()).filter(|v| !v.is_empty())).unwrap_or("").to_string()
}

/// `hmacSha256Matches`: hex (any case) or base64, an optional `sha256=` prefix.
pub fn hmac_matches(raw: &str, secret: &str, provided: &str) -> bool {
    let t = provided.trim();
    let got = match t.get(..6) {
        Some(p) if p.eq_ignore_ascii_case("sha256") && t[6..].starts_with(['=', ':']) => t[7..].trim_start(),
        _ => t,
    };
    if got.is_empty() || secret.is_empty() {
        return false;
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(raw.as_bytes());
    let bytes = mac.finalize().into_bytes();
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    safe_equal(&got.to_lowercase(), &hex) || safe_equal(got, &b64)
}

fn items(body: &Value) -> Vec<&Value> {
    match body {
        Value::Array(a) => a.iter().collect(),
        v => vec![v],
    }
}

/// `String(x)` for a template literal piece.
fn s(v: Option<&Value>) -> String {
    js_string(v)
}

/// Each courier's `parseWebhook`, as pure as the TS ones.
pub fn parse_webhook(
    c: &Courier,
    raw: &str,
    h: &HashMap<String, String>,
    query: &HashMap<String, String>,
) -> Result<Vec<Notice>, Parse> {
    if !c.has_webhook {
        return Err(Parse::NoWebhook);
    }
    let name = match c.id {
        "delhivery" => "Delhivery",
        "shiprocket" => "Shiprocket",
        "shipway" => "Shipway",
        "ekart" => "Ekart",
        "shadowfax" => "Shadowfax",
        _ => "Xpressbees",
    };
    let Some(secret) = c.webhook_secret.as_deref() else {
        return Err(Parse::Auth(format!("{name} webhook secret is not configured.")));
    };
    let auth = |ok: bool| if ok { Ok(()) } else { Err(Parse::Auth(format!("{name} webhook token did not match."))) };
    match c.id {
        "delhivery" => {
            let got = hdr(h, "x-webhook-token").or(hdr(h, "authorization")).unwrap_or("");
            auth(safe_equal(got, secret))?;
        }
        "shiprocket" => {
            let got = hdr(h, "x-api-key").or(hdr(h, "x-webhook-token")).or(hdr(h, "authorization")).unwrap_or("");
            auth(safe_equal(got, secret))?;
        }
        "shipway" => {
            let got = query.get("token").map(String::as_str).or(hdr(h, "x-webhook-token")).unwrap_or("").trim();
            auth(!got.is_empty() && safe_equal(got, secret))?;
        }
        "ekart" => {
            let sig = first_header(h, &["x-ekart-signature", "x-ekart-webhook-signature", "x-hmac-sha256", "x-signature"]);
            auth(!sig.is_empty() && hmac_matches(raw, secret, &sig))?;
        }
        "shadowfax" => {
            let a = hdr(h, "authorization").unwrap_or("");
            let got = strip_token_prefix(a).trim();
            auth(!got.is_empty() && safe_equal(got, secret))?;
        }
        _ => {
            let sig = first_header(h, &["x-hmac-sha256", "x-xpressbees-signature"]);
            let token = first_header(h, &["x-webhook-token", "x-webhook-secret"]);
            let ok = if !sig.is_empty() { hmac_matches(raw, secret, &sig) } else { !token.is_empty() && safe_equal(&token, secret) };
            auth(ok)?;
        }
    }
    let body: Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        // JSON.parse accepts a few things serde does not (lone surrogates): hand those over.
        Err(e) if e.is_syntax() && raw.contains("\\u") => return Err(Parse::Unsure("body JSON.parse may read".into())),
        Err(_) => return Err(Parse::NotJson),
    };
    let mut out = Vec::new();
    for item in items(&body) {
        if !item.is_object() {
            continue;
        }
        let r = Some(item);
        let notice = match c.id {
            "delhivery" => {
                let shipment = coalesce(&[prop(r, "Shipment"), prop(r, "shipment"), r]);
                let awb = coalesce(&[prop(shipment, "AWB"), prop(shipment, "awb"), prop(shipment, "waybill"), prop(r, "waybill")]);
                let Some(waybill) = non_empty_str(awb) else { continue };
                let status = prop(shipment, "Status");
                let status_name = match status {
                    Some(Value::String(_)) => status,
                    _ => coalesce(&[prop(status, "Status"), prop(status, "StatusType")]),
                };
                let stamp = coalesce(&[prop(shipment, "StatusDateTime"), prop(shipment, "statusDateTime")]);
                let stamp = match stamp {
                    Some(v) => s(Some(v)),
                    None => {
                        if nullish(status_name) {
                            String::new()
                        } else {
                            s(status_name)
                        }
                    }
                };
                Notice { event_id: format!("{waybill}:{stamp}"), waybill }
            }
            "shiprocket" => {
                let Some(waybill) = non_empty_str(coalesce(&[prop(r, "awb"), prop(r, "awb_code"), prop(r, "AWB")])) else { continue };
                let status = coalesce(&[prop(r, "current_status"), prop(r, "status")]);
                let stamp = coalesce(&[prop(r, "current_timestamp"), prop(r, "updated_at")]);
                Notice { event_id: format!("{waybill}:{}:{}", or_empty(status), or_empty(stamp)), waybill }
            }
            "shipway" => {
                let waybill = or_empty(prop(r, "awbno")).trim().to_string();
                if waybill.is_empty() {
                    continue;
                }
                let status = or_empty(coalesce(&[prop(r, "current_status"), prop(r, "scans_current_status")]));
                let at = or_empty(coalesce(&[prop(r, "status_time"), prop(r, "scans_current_status_time")]));
                Notice { event_id: format!("{waybill}:{status}:{at}"), waybill }
            }
            "ekart" => {
                let Some(waybill) = non_empty_str(prop(r, "id")) else { continue };
                Notice { event_id: format!("{waybill}:{}:{}", or_empty(prop(r, "status")), or_empty(prop(r, "ctime"))), waybill }
            }
            "shadowfax" => {
                let Some(waybill) = non_empty_str(prop(r, "awb_number")) else { continue };
                let event = or_empty(coalesce(&[prop(r, "event"), prop(r, "status")]));
                Notice { event_id: format!("{waybill}:{event}:{}", or_empty(prop(r, "event_timestamp"))), waybill }
            }
            _ => {
                let Some(waybill) = non_empty_str(coalesce(&[prop(r, "awb_number"), prop(r, "awb")])) else { continue };
                let code = or_empty(coalesce(&[prop(r, "status_code"), prop(r, "status")]));
                let stamp = or_empty(coalesce(&[prop(r, "event_time"), prop(r, "updated_at")]));
                Notice { event_id: format!("{waybill}:{code}:{stamp}"), waybill }
            }
        };
        out.push(notice);
    }
    Ok(out)
}

/// `String(x ?? '')`.
fn or_empty(v: Option<&Value>) -> String {
    if nullish(v) {
        String::new()
    } else {
        s(v)
    }
}

/// `.replace(/^Token\s+/i, '')`.
fn strip_token_prefix(a: &str) -> &str {
    match a.get(..5) {
        Some(p) if p.eq_ignore_ascii_case("token") => {
            let rest = &a[5..];
            let trimmed = rest.trim_start_matches(|c: char| c.is_whitespace());
            if trimmed.len() < rest.len() {
                trimmed
            } else {
                a
            }
        }
        _ => a,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pincodes_and_urls() {
        assert!(valid_pincode(Some("110 001")));
        assert!(!valid_pincode(Some("010001")));
        assert!(base_url_ok(Some("https://track.delhivery.com"), &["delhivery.com"]));
        assert!(base_url_ok(Some("https://track.delhivery.com:443/x"), &["delhivery.com"]));
        assert!(!base_url_ok(Some("https://evil.com"), &["delhivery.com"]));
        assert!(!base_url_ok(Some("http://delhivery.com"), &["delhivery.com"]));
        assert!(email_ok(Some(" a@b.in ")) && !email_ok(Some("a@b")) && !email_ok(Some("a@@b.in")));
        assert!(shipway_email_ok("a@b.in") && !shipway_email_ok("a@b"));
        assert_eq!(strip_token_prefix("Token  abc"), "abc");
        assert_eq!(strip_token_prefix("Tokenabc"), "Tokenabc");
        let q = query_map("token=a+b%21&token=x");
        assert_eq!(q.get("token").map(String::as_str), Some("a b!"));
    }

    /// Every case from gen_courier.ts (the real TS factories, adapters and settings schema).
    #[test]
    fn courier_parity() {
        let all: Value = serde_json::from_str(include_str!("../../../tools/actions_parity/courier-cases.json")).unwrap();
        let strmap = |v: &Value| -> HashMap<String, String> {
            v.as_object().into_iter().flatten().map(|(k, v)| (k.clone(), v.as_str().unwrap_or_default().to_string())).collect()
        };
        let mut bad = Vec::new();
        let configs = all["configs"].as_array().unwrap();
        for c in configs {
            let got = validate(c["provider"].as_str().unwrap(), &strmap(&c["config"]));
            let want_ok = c["ok"].as_bool().unwrap();
            let want_secret = c["webhookSecret"].as_str().map(str::to_string);
            if got.is_some() != want_ok || (want_ok && got.as_ref().unwrap().webhook_secret != want_secret) {
                bad.push(format!("config {} {}: rust {:?}", c["provider"], c["config"], got));
            }
        }
        let hooks = all["hooks"].as_array().unwrap();
        for h in hooks {
            let id = h["provider"].as_str().unwrap();
            let courier = Courier {
                id: validate(id, &HashMap::from([("x".to_string(), String::new())])).map(|c| c.id).unwrap_or(match id {
                    "delhivery" => "delhivery",
                    "shiprocket" => "shiprocket",
                    "shipway" => "shipway",
                    "ekart" => "ekart",
                    "shadowfax" => "shadowfax",
                    _ => "xpressbees",
                }),
                webhook_secret: h["secret"].as_str().map(str::to_string),
                has_webhook: true,
            };
            let got = match parse_webhook(&courier, h["rawBody"].as_str().unwrap(), &strmap(&h["headers"]), &strmap(&h["query"])) {
                Ok(n) => json!({ "notices": n.iter().map(|n| json!({ "waybill": n.waybill, "eventId": n.event_id })).collect::<Vec<_>>() }),
                Err(Parse::Auth(_)) => json!({ "error": "auth" }),
                Err(Parse::NotJson) => json!({ "error": "bad_response" }),
                Err(e) => json!({ "error": format!("{e:?}") }),
            };
            if got != h["expected"] {
                bad.push(format!("hook {id} {}: rust {got} ts {}", h["label"], h["expected"]));
            }
        }
        let settings = all["settings"].as_array().unwrap();
        for c in settings {
            let got = parse_settings(&c["raw"]).map(|s| s.enabled).map_err(|e| e.to_string());
            let want: Vec<String> = serde_json::from_value(c["enabled"].clone()).unwrap();
            if got.as_ref() != Ok(&want) {
                bad.push(format!("settings {}: rust {got:?} ts {want:?}", c["raw"]));
            }
        }
        let n = configs.len() + hooks.len() + settings.len();
        println!("courier parity: {} configs, {} hooks, {} settings; {} different", configs.len(), hooks.len(), settings.len(), bad.len());
        assert!(bad.is_empty() && n >= 300, "{}", bad.join("\n"));
    }
}
