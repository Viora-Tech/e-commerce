//! Couriers in storefront-rs (copied from api-rs/src/procs/courier_core.rs, 29 Dec 2026, for the
//! live rate calls inside the checkout delivery quote): the `ShippingProvider` contract (packages/shipping/src/types.ts), the
//! registry that makes a provider from the store's saved settings (core shipping/settings.ts
//! `connectedShippingProviders` / `activeShippingProviders`), and the one HTTP client every
//! adapter sends through.
//!
//! Inputs and answers are JSON values shaped exactly like the TS types (`CreateShipmentInput`,
//! `Tracking`, `RateOption`, ...), so flows build them as TS does and adapters read them as TS
//! adapters do. An adapter module (`courier_<id>.rs`) answers `factory()`; `None` means it is not
//! ported yet and every flow that would need it hands back to TS.
//!
//! Tests never reach a real courier: with `STOREFRONT_RS_COURIER_FAKE=http://127.0.0.1:<port>` set,
//! every courier request goes to that base instead, keeping its path and query, with the host it
//! was meant for in `x-courier-host` (tools/courier_fake.ts answers it; the parity harness points
//! TS at the same fake through tools/courier_fetch_shim.ts).

use serde_json::Value;
use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;

/// `CourierErrorKind`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Auth,
    RateLimited,
    Unavailable,
    Timeout,
    BadResponse,
    NotConfigured,
    Rejected,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Auth => "auth",
            Kind::RateLimited => "rate_limited",
            Kind::Unavailable => "unavailable",
            Kind::Timeout => "timeout",
            Kind::BadResponse => "bad_response",
            Kind::NotConfigured => "not_configured",
            Kind::Rejected => "rejected",
        }
    }
}

/// `CourierError`, plus `Port`: a branch of the adapter api-rs does not have (hand back to TS).
#[derive(Clone, Debug)]
pub enum CourierErr {
    Courier { kind: Kind, provider: String, message: String, status: Option<u16>, detail: Option<Value>, reason: Option<String> },
    /// An ordinary `Error` an adapter throws (TS `new Error(..)`): its message.
    Plain(String),
    Port(String),
}

impl CourierErr {
    pub fn courier(kind: Kind, provider: &str, message: impl Into<String>) -> Self {
        CourierErr::Courier { kind, provider: provider.to_string(), message: message.into(), status: None, detail: None, reason: None }
    }
    pub fn port(why: impl Into<String>) -> Self {
        CourierErr::Port(why.into())
    }
}

pub type CResult<T> = Result<T, CourierErr>;
pub type Fut<'a, T> = Pin<Box<dyn Future<Output = CResult<T>> + Send + 'a>>;

fn unsupported<'a, T: Send + 'a>(what: &'static str) -> Fut<'a, T> {
    Box::pin(async move { Err(CourierErr::port(format!("adapter method not ported: {what}"))) })
}

/// `ShippingProvider`. Optional TS methods default to "not ported"; `has(..)` says whether the
/// TS provider has the method at all (flows branch on `provider.method ? .. : ..`).
pub trait Courier: Send + Sync {
    fn id(&self) -> &str;
    fn label(&self) -> &str;
    /// The provider's optional readonly fields (`coverage`, `requiresTrackingNumber`,
    /// `tracksManually`, `defaultPickupLocationName`, `quoteIsCharge`, `pickupPerParcel`,
    /// `defaultServiceId`, `services`, `trackBatchSize`), as TS has them (absent = None).
    fn field(&self, _name: &str) -> Option<Value> {
        None
    }
    /// Whether the TS provider defines this optional method (`quoteRate`, `quoteOptions`,
    /// `ownAccounts`, `pushOrder`, `trackMany`, `getLabel`, `schedulePickup`, `ndrAction`,
    /// `createReturnPickup`, `cancelSavedOrder`, ...).
    fn has(&self, _method: &str) -> bool {
        false
    }
    fn quote_rate<'a>(&'a self, _q: &'a Value) -> Fut<'a, Option<Value>> {
        unsupported("quoteRate")
    }
    fn quote_options<'a>(&'a self, _q: &'a Value) -> Fut<'a, Vec<Value>> {
        unsupported("quoteOptions")
    }
    fn own_accounts(&self) -> Fut<'_, Vec<Value>> {
        unsupported("ownAccounts")
    }
    fn check_serviceability<'a>(&'a self, _q: &'a Value) -> Fut<'a, Value> {
        unsupported("checkServiceability")
    }
    fn create_shipment<'a>(&'a self, _input: &'a Value) -> Fut<'a, Value> {
        unsupported("createShipment")
    }
    fn push_order<'a>(&'a self, _input: &'a Value) -> Fut<'a, Value> {
        unsupported("pushOrder")
    }
    fn cancel_pushed_order<'a>(&'a self, _pushed: &'a Value) -> Fut<'a, ()> {
        unsupported("cancelPushedOrder")
    }
    fn cancel_saved_order<'a>(&'a self, _saved: &'a Value) -> Fut<'a, String> {
        unsupported("cancelSavedOrder")
    }
    fn track<'a>(&'a self, _waybill: &'a str) -> Fut<'a, Value> {
        unsupported("track")
    }
    /// `trackMany`: per waybill, the tracking or null.
    fn track_many<'a>(&'a self, _waybills: &'a [String]) -> Fut<'a, Vec<(String, Option<Value>)>> {
        unsupported("trackMany")
    }
    fn cancel<'a>(&'a self, _waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        unsupported("cancel")
    }
    /// `getLabel`: the PDF bytes.
    fn get_label<'a>(&'a self, _waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, Vec<u8>> {
        unsupported("getLabel")
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        unsupported("verifyCredentials")
    }
    fn schedule_pickup<'a>(&'a self, _input: &'a Value) -> Fut<'a, Value> {
        unsupported("schedulePickup")
    }
    fn ndr_action<'a>(&'a self, _input: &'a Value) -> Fut<'a, Value> {
        unsupported("ndrAction")
    }
    fn create_return_pickup<'a>(&'a self, _input: &'a Value) -> Fut<'a, Value> {
        unsupported("createReturnPickup")
    }
    /// `getWalletBalance`: the courier account's balance in paise (money helper, round 15).
    fn get_wallet_balance(&self) -> Fut<'_, i64> {
        unsupported("getWalletBalance")
    }
    /// `openConnections`: TS warms sockets; nothing to match, so the default does nothing.
    fn open_connections(&self) -> Fut<'_, ()> {
        Box::pin(async { Ok(()) })
    }
}

/// `ShippingProviderFactory` without `create`'s generic config: `make` validates the raw
/// (decrypted) settings and builds the provider, or returns `validateConfig`'s errors.
pub struct Factory {
    pub id: &'static str,
    pub label: &'static str,
    /// `fields`: (key, secret).
    pub fields: &'static [(&'static str, bool)],
    pub capabilities: &'static [&'static str],
    pub serviceability_without_credentials: bool,
    pub make: fn(&Value) -> Result<Box<dyn Courier>, Vec<String>>,
}

/// Every domestic adapter (abroad-only couriers and India Post are never asked at checkout); an id missing here, or an adapter answering `None`, hands back.
pub fn factory(id: &str) -> Option<Factory> {
    match id {
        "fake" => super::fake::factory(),
        "delhivery" => super::delhivery::factory(),
        "shiprocket" => super::shiprocket::factory(),
        "rapidshyp" => super::rapidshyp::factory(),
        "shipway" => super::shipway::factory(),
        "bluedart" => super::bluedart::factory(),
        "dtdc" => super::dtdc::factory(),
        "xpressbees" => super::xpressbees::factory(),
        "ekart" => super::ekart::factory(),
        "shadowfax" => super::shadowfax::factory(),
        _ => None,
    }
}

/// `describeCourierFailure`.
pub fn describe(err: &CourierErr) -> String {
    match err {
        CourierErr::Courier { kind, .. } => match kind {
            Kind::Auth => "The courier rejected our credentials.".into(),
            Kind::Timeout | Kind::Unavailable => "The courier did not answer.".into(),
            Kind::RateLimited => "The courier is rate limiting us.".into(),
            _ => "The courier answered with an error.".into(),
        },
        CourierErr::Plain(m) => m.clone(),
        CourierErr::Port(m) => m.clone(),
    }
}

/// `describeCourierFailureForStaff`.
pub fn describe_for_staff(err: &CourierErr) -> String {
    if let CourierErr::Courier { kind, message, reason, .. } = err {
        if matches!(kind, Kind::Rejected | Kind::BadResponse) {
            return message.clone();
        }
        if let Some(r) = reason {
            return format!("The courier refused it: {r}");
        }
    }
    describe(err)
}

pub use super::js::*;

tokio::task_local! {
    /// Inside [`changing`]: whether a request has left for the courier yet.
    static SENT: std::cell::Cell<bool>;
}

/// A request is about to leave for the courier (call it right before `.send()`).
pub fn mark_sent() {
    let _ = SENT.try_with(|c| c.set(true));
}

/// Runs a courier call that changes something at the courier (cancel, NDR answer, pickup,
/// booking, return pickup). A branch api-rs does not read (`Port`) hands back only while nothing
/// has been sent: once a request went out, handing back would make TS ask the courier a second
/// time (a second booking), so it becomes a plain error instead, as Delhivery's own adapter does.
pub async fn changing<T>(fut: impl std::future::Future<Output = CResult<T>>) -> CResult<T> {
    SENT.scope(std::cell::Cell::new(false), async move {
        match fut.await {
            Err(CourierErr::Port(why)) if SENT.with(|c| c.get()) => Err(CourierErr::Plain(format!(
                "The courier was asked, but its answer could not be read here ({why}). Check the courier's panel before trying again."
            ))),
            other => other,
        }
    })
    .await
}

// ---- HTTP ---------------------------------------------------------------------------------------

/// One client for every courier call (adapters set their own per-request timeouts as TS does).
pub fn http() -> &'static reqwest::Client {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    HTTP.get_or_init(|| reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap_or_default())
}

/// The fake courier base when tests set one.
pub fn fake_base() -> Option<String> {
    std::env::var("STOREFRONT_RS_COURIER_FAKE").ok().filter(|s| !s.is_empty()).map(|s| s.trim_end_matches('/').to_string())
}

/// The URL a request really goes to, and the `x-courier-host` header when it is rerouted to the
/// fake. Every adapter builds its request with `request(..)`, never `http()` directly.
pub fn route(url: &str) -> (String, Option<String>) {
    let Some(fake) = fake_base() else { return (url.to_string(), None) };
    let Some(rest) = url.split_once("://").map(|x| x.1) else { return (url.to_string(), None) };
    let (host, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    (format!("{fake}{path}"), Some(host.to_string()))
}

/// A request to a courier: method, URL (rerouted to the fake in tests).
pub fn request(method: reqwest::Method, url: &str) -> reqwest::RequestBuilder {
    let (to, host) = route(url);
    crate::net_guard::check(&to);
    let b = http().request(method, to);
    match host {
        Some(h) => b.header("x-courier-host", h),
        None => b,
    }
}

// ---- courierFetch -------------------------------------------------------------------------------

/// `COURIER_TIMEOUT_MS`.
pub const TIMEOUT_MS: u64 = 6_000;

const REASON_KEYS: &[&str] = &[
    "message", "msg", "remarks", "remark", "rmk", "error", "errors", "reason", "error_message", "errormessage", "description", "detail",
    "not_updated_fields", "data", "result",
];

fn url_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(?i)https?://\S+").expect("url regex"))
}

fn secret_key(k: &str) -> bool {
    let l = k.to_lowercase();
    ["token", "key", "secret", "password", "auth", "url", "link", "path"].iter().any(|w| l.contains(w))
}

/// `reasonFrom`.
fn reason_from(v: &Value, depth: u8) -> Option<String> {
    match v {
        Value::String(s) => Some(super::js::js_trim(s).to_string()).filter(|s| !s.is_empty()),
        _ if depth > 2 => None,
        Value::Array(a) => {
            let parts: Vec<String> = a.iter().filter_map(|x| reason_from(x, depth + 1)).collect();
            (!parts.is_empty()).then(|| parts.join("; "))
        }
        Value::Object(m) => {
            // `new Map(entries.map(([k, v]) => [k.toLowerCase(), v]))`: a later key wins.
            let mut by_key: Vec<(String, &Value)> = Vec::new();
            for (k, x) in m {
                let l = k.to_lowercase();
                match by_key.iter_mut().find(|(kk, _)| *kk == l) {
                    Some(slot) => slot.1 = x,
                    None => by_key.push((l, x)),
                }
            }
            for key in REASON_KEYS {
                let Some((_, x)) = by_key.iter().find(|(k, _)| k == key) else { continue };
                let Some(found) = reason_from(x, depth + 1) else { continue };
                return Some(if *key == "not_updated_fields" { format!("not updated: {found}") } else { found });
            }
            None
        }
        _ => None,
    }
}

fn scrub(v: &Value) -> Option<Value> {
    Some(match v {
        Value::String(s) => Value::String(url_re().replace_all(s, "[link]").into_owned()),
        Value::Array(a) => Value::Array(a.iter().map(|x| scrub(x).unwrap_or(Value::Null)).collect()),
        Value::Object(m) => Value::Object(m.iter().filter(|(k, _)| !secret_key(k)).filter_map(|(k, x)| scrub(x).map(|y| (k.clone(), y))).collect()),
        other => other.clone(),
    })
}

/// `bodySnippet`.
fn body_snippet(body: &Value) -> Option<String> {
    let s = serde_json::to_string(&scrub(body)?).ok()?;
    (!matches!(s.as_str(), "{}" | "[]" | "null")).then_some(s)
}

enum Empty {
    Empty,
    Html,
}

/// `readRefusal`.
fn read_refusal(text: &str) -> (Option<String>, Option<Empty>) {
    if super::js::js_trim(text).is_empty() {
        return (None, Some(Empty::Empty));
    }
    let reason = match serde_json::from_str::<Value>(text) {
        Ok(body) => reason_from(&body, 0).or_else(|| body_snippet(&body)),
        Err(_) => {
            static HTML: OnceLock<regex::Regex> = OnceLock::new();
            if HTML.get_or_init(|| regex::Regex::new(r"(?i)<[a-z!]").expect("html regex")).is_match(text) {
                return (None, Some(Empty::Html));
            }
            Some(url_re().replace_all(super::js::js_trim(text), "[link]").into_owned())
        }
    };
    let Some(reason) = reason.filter(|r| !r.is_empty()) else { return (None, Some(Empty::Empty)) };
    static WS: OnceLock<regex::Regex> = OnceLock::new();
    let flat = WS.get_or_init(|| regex::Regex::new(r"\s+").expect("ws regex")).replace_all(&reason, " ").into_owned();
    // `.length` / `.slice` count UTF-16 units.
    let units: Vec<u16> = flat.encode_utf16().collect();
    if units.len() > 200 {
        let cut = String::from_utf16_lossy(&units[..199]);
        return (Some(format!("{cut}…")), None);
    }
    (Some(flat), None)
}

/// An answer from a courier that `courierFetch` let through (2xx).
pub struct Reply {
    pub status: u16,
    pub text: String,
}

/// [`Reply`] with the body as bytes (a label PDF) and its content type.
pub struct ReplyBytes {
    pub status: u16,
    pub content_type: String,
    pub bytes: Vec<u8>,
}

/// `courierFetch(provider, url, init)`: 401/403 auth, 429 rate limited, any other non-2xx
/// unavailable (a 4xx keeps the courier's reason), a timeout or transport failure likewise.
pub async fn courier_fetch(provider: &str, req: reqwest::RequestBuilder, timeout_ms: u64) -> CResult<Reply> {
    let r = courier_fetch_bytes(provider, req, timeout_ms).await?;
    // `res.text()`: UTF-8, a bad sequence replaced (and a leading BOM dropped).
    let text = String::from_utf8_lossy(&r.bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text).to_string();
    Ok(Reply { status: r.status, text })
}

/// `courierFetch` for a body read as bytes (`res.arrayBuffer()`): the same errors as
/// [`courier_fetch`], the refusal reason read from the body as text.
pub async fn courier_fetch_bytes(provider: &str, req: reqwest::RequestBuilder, timeout_ms: u64) -> CResult<ReplyBytes> {
    mark_sent();
    let sent = req.timeout(std::time::Duration::from_millis(timeout_ms)).send().await;
    let res = match sent {
        Ok(r) => r,
        Err(e) if e.is_timeout() => {
            return Err(CourierErr::courier(Kind::Timeout, provider, format!("{provider} did not answer within {timeout_ms}ms.")));
        }
        Err(_) => return Err(CourierErr::courier(Kind::Unavailable, provider, format!("Could not reach {provider}."))),
    };
    let status = res.status().as_u16();
    let with_status = |kind: Kind, message: String, reason: Option<String>| CourierErr::Courier {
        kind,
        provider: provider.to_string(),
        message,
        status: Some(status),
        detail: None,
        reason,
    };
    if status == 401 || status == 403 {
        return Err(with_status(Kind::Auth, format!("{provider} rejected the credentials."), None));
    }
    if status == 429 {
        return Err(with_status(Kind::RateLimited, format!("{provider} is rate limiting us."), None));
    }
    let content_type = res.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let bytes = match res.bytes().await {
        Ok(b) => b.to_vec(),
        Err(e) if e.is_timeout() => {
            return Err(CourierErr::courier(Kind::Timeout, provider, format!("{provider} did not answer within {timeout_ms}ms.")));
        }
        Err(_) if (200..300).contains(&status) => return Err(CourierErr::port("courier body could not be read")),
        Err(_) => Vec::new(),
    };
    if !(200..300).contains(&status) {
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let (reason, empty) = if status < 500 { read_refusal(&text) } else { (None, None) };
        let why = match empty {
            Some(Empty::Empty) => " with an empty reply, no reason given",
            Some(Empty::Html) => " with an error page, no reason given",
            None => "",
        };
        let message = match &reason {
            Some(r) => format!("{provider} refused the request: {r}"),
            None => format!("{provider} returned HTTP {status}{why}."),
        };
        return Err(with_status(Kind::Unavailable, message, reason));
    }
    Ok(ReplyBytes { status, content_type, bytes })
}

/// `courierJson`.
pub fn courier_json(provider: &str, text: &str) -> CResult<Value> {
    serde_json::from_str(text).map_err(|_| {
        let head: String = String::from_utf16_lossy(&text.encode_utf16().take(120).collect::<Vec<u16>>());
        CourierErr::courier(Kind::BadResponse, provider, format!("{provider} returned a non-JSON body ({head})."))
    })
}

/// JavaScript `encodeURIComponent` (courier URLs carry waybills and names).
pub fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `Number(text)` for a courier's text field (only Shiprocket's wallet balance reads it).
pub fn js_number_text(text: &str) -> f64 {
    let t = super::js::js_trim(text);
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().ok().filter(|_| !t.contains(|c: char| c.is_ascii_alphabetic() && c != 'e' && c != 'E')).unwrap_or(f64::NAN)
}
