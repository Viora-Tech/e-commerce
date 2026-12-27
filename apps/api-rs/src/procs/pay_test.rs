//! Each payment gateway's read-only `testConnection()` (the Connect page's "Test connection",
//! `payments.connect`'s key check and going Live): Razorpay (`orders.all({ count: 1 })`),
//! Cashfree (an order id that cannot exist), Snapmint (order status of one that cannot exist)
//! and Velocity (sessions of one that cannot exist). Hosts are each package's own, or the
//! `<GATEWAY>_BASE_URL` override the TS packages read too (tests: local fakes).
//!
//! Two steps, so nothing hands back after a gateway saw the request: `prepare` builds the
//! request and does every check that could hand back (Decentro, a base URL `new URL` refuses, a
//! key `fetch` would not send as a header); `probe` sends it and answers every outcome in TS's
//! words, network failures with Bun's (`pay_net`).
use super::pay_core::hand_back;
use super::pay_net::{header_ok, js_string, send, Got, NetErr};
use super::R;
use serde_json::{json, Map, Value};
use std::time::Duration;

fn s<'a>(cfg: &'a Map<String, Value>, k: &str) -> &'a str {
    cfg.get(k).and_then(Value::as_str).unwrap_or("")
}

fn result(ok: bool, message: impl Into<String>) -> Value {
    json!({ "ok": ok, "message": message.into() })
}

/// `testBaseUrl(env) || fallback` (in production only a loopback override counts).
fn base(env: &str, fallback: &str) -> String {
    super::kit_writes_money2::test_base(env).unwrap_or_else(|| fallback.to_string())
}

/// `Date.now().toString(36)`.
fn now36() -> String {
    let mut n = chrono::Utc::now().timestamp_millis().max(0) as u64;
    let mut out = Vec::new();
    loop {
        let d = (n % 36) as u8;
        out.push(if d < 10 { b'0' + d } else { b'a' + d - 10 });
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn rand_hex(n: usize) -> R<String> {
    use ring::rand::SecureRandom;
    let mut b = vec![0u8; n];
    ring::rand::SystemRandom::new().fill(&mut b).map_err(|_| hand_back("no randomness"))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// `new URL(path, base)` for an absolute path.
fn join(base: &str, path: &str) -> R<url::Url> {
    url::Url::parse(base).and_then(|b| b.join(path)).map_err(|_| hand_back("gateway base URL (new URL throws)"))
}

/// JSON body as the packages read it: `{}` when empty or not JSON.
fn body_json(text: &str) -> Value {
    super::pay_net::json_or_empty(text)
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Gw {
    Razorpay,
    Cashfree,
    Snapmint,
    Velocity,
}

/// A key check ready to send: everything that could hand back is already behind it.
pub(super) struct Probe {
    gw: Gw,
    url: String,
    headers: Vec<(&'static str, String)>,
    timeout: Duration,
}

fn checked(gw: Gw, url: String, headers: Vec<(&'static str, String)>, timeout: Duration) -> R<Probe> {
    if headers.iter().any(|(_, v)| !header_ok(v)) {
        return Err(hand_back("a key fetch would refuse as a header value"));
    }
    if url::Url::parse(&url).is_err() {
        return Err(hand_back("gateway URL does not parse"));
    }
    Ok(Probe { gw, url, headers, timeout })
}

/// The validated config's `testConnection()` request, built before anything is sent.
pub(super) fn prepare(id: &str, cfg: &Map<String, Value>) -> R<Probe> {
    match id {
        "razorpay" => {
            let root = base("RAZORPAY_BASE_URL", "https://api.razorpay.com");
            let url = format!("{}/v1/orders?count=1&skip=0", root.trim_end_matches('/'));
            let token = s(cfg, "accessToken");
            let auth = if !token.is_empty() {
                format!("Bearer {token}")
            } else {
                use base64::Engine;
                format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", s(cfg, "keyId"), s(cfg, "keySecret"))))
            };
            checked(Gw::Razorpay, url, vec![("authorization", auth), ("accept", "application/json, text/plain, */*".to_string())], Duration::from_secs(60))
        }
        "cashfree" => {
            let host_default = if s(cfg, "mode") == "live" { "https://api.cashfree.com/pg" } else { "https://sandbox.cashfree.com/pg" };
            let url = format!("{}/orders/connection-test-{}", base("CASHFREE_BASE_URL", host_default), rand_hex(4)?);
            let headers = vec![
                ("x-client-id", s(cfg, "appId").to_string()),
                ("x-client-secret", s(cfg, "secretKey").to_string()),
                ("x-api-version", "2026-01-01".to_string()),
                ("content-type", "application/json".to_string()),
            ];
            checked(Gw::Cashfree, url, headers, Duration::from_secs(15))
        }
        "snapmint" => {
            let host_default = if s(cfg, "mode") == "live" { "https://api.snapmint.com" } else { "https://sandboxapi.snapmint.com" };
            let mut url = join(&base("SNAPMINT_BASE_URL", host_default), "/v1/merchants/orders/order_status")?;
            url.query_pairs_mut().append_pair("order_id", &format!("connection-test-{}", now36()));
            let headers = vec![
                ("accept", "application/json".to_string()),
                ("content-type", "application/json".to_string()),
                ("authorization", format!("Bearer {}", s(cfg, "merchantToken"))),
            ];
            checked(Gw::Snapmint, url.to_string(), headers, Duration::from_secs(15))
        }
        "velocity" => {
            use base64::Engine;
            let host_default = if s(cfg, "mode") == "live" { "https://loki.velocity.in" } else { "https://loki.stagingvelocity.in" };
            let url = join(&base("VELOCITY_BASE_URL", host_default), &format!("/merchant/api/orders/connection-test-{}/sessions", now36()))?;
            let (key, secret) = (super::input::js_trim(s(cfg, "apiKey")).to_string(), s(cfg, "apiSecret").to_string());
            let headers = vec![
                ("accept", "application/json".to_string()),
                ("content-type", "application/json".to_string()),
                ("authorization", format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{key}:{secret}")))),
                ("x-merchant-id", super::input::js_trim(s(cfg, "merchantId")).to_string()),
            ];
            checked(Gw::Velocity, url.to_string(), headers, Duration::from_secs(15))
        }
        other => Err(hand_back(format!("testConnection for {other} is not ported"))),
    }
}

/// Sends the check and answers every outcome (`{ ok, message }`); never hands back.
pub(super) async fn probe(p: &Probe) -> Value {
    let headers: Vec<(&str, String)> = p.headers.iter().map(|(k, v)| (*k, v.clone())).collect();
    let got = send("GET", &p.url, &headers, None, p.timeout).await;
    match p.gw {
        Gw::Razorpay => razorpay(got),
        Gw::Cashfree => cashfree(got),
        Gw::Snapmint => snapmint(got),
        Gw::Velocity => velocity(got),
    }
}

/// `RazorpayProvider.testConnection` through the razorpay SDK: `GET /v1/orders?count=1&skip=0`,
/// basic auth or the OAuth bearer token. SDK errors: a network failure has no `statusCode`, and
/// the detail is `error.description` when truthy (`${detail}`).
fn razorpay(got: Result<Got, NetErr>) -> Value {
    let unreachable = || result(false, "Couldn't reach Razorpay. Try again in a minute.");
    let Ok(f) = got else { return unreachable() };
    if (200..300).contains(&f.status) {
        return result(true, "Connected. Razorpay accepted these keys.");
    }
    if f.status == 401 {
        return result(false, "Razorpay didn't accept these keys. Copy the Key ID and Key secret again, both from the same mode (Test or Live).");
    }
    let body: Value = serde_json::from_str(&f.text).unwrap_or(Value::Null);
    match body.get("error").filter(|e| e.is_object()).and_then(|e| e.get("description")) {
        Some(d) if super::pay_net::js_truthy(d) => result(false, format!("Couldn't reach Razorpay: {}", js_string(d))),
        _ => unreachable(),
    }
}

/// `CashfreeProvider.testConnection` (`cashfreeRequest` GET `/orders/connection-test-<hex>`).
fn cashfree(got: Result<Got, NetErr>) -> Value {
    let ok = || result(true, "Connected. Cashfree accepted these keys.");
    let f = match got {
        Ok(f) => f,
        Err(NetErr::Timeout) => return result(false, "Could not reach Cashfree: Cashfree did not answer in 15s"),
        Err(NetErr::Failed(words)) => return result(false, format!("Could not reach Cashfree: {words}")),
    };
    let status = f.status;
    if (200..300).contains(&status) || status == 404 {
        return ok();
    }
    if status == 401 || status == 403 {
        return result(false, "Cashfree didn't accept these keys. Check the App ID and Secret key, and that Test or Live matches the keys.");
    }
    let json = body_json(&f.text);
    let message = match json.get("message") {
        None | Some(Value::Null) => format!("Cashfree request failed ({status})"),
        Some(m) => js_string(m),
    };
    result(false, format!("Could not reach Cashfree: {message}"))
}

/// `SnapmintProvider.testConnection` (`snapmintRequest` on the api host, bearer merchant token).
fn snapmint(got: Result<Got, NetErr>) -> Value {
    let f = match got {
        Ok(f) => f,
        Err(NetErr::Timeout) => return result(false, "Could not reach Snapmint: Snapmint did not answer in 15s"),
        Err(NetErr::Failed(words)) => return result(false, format!("Could not reach Snapmint: {words}")),
    };
    let http = f.status;
    let json = body_json(&f.text);
    let field = |k: &str| json.get(k).filter(|_| json.is_object());
    let says_error = matches!(field("status"), Some(Value::String(st)) if st.to_lowercase() == "error");
    let ok_http = (200..300).contains(&http);
    let good = result(true, "Connected. Snapmint accepted this merchant token.");
    if ok_http && !says_error {
        return good;
    }
    let code = match field("code") {
        Some(Value::String(c)) if !c.is_empty() => Some(c.clone()),
        _ => None,
    };
    let words = match field("message") {
        Some(Value::String(m)) if !m.is_empty() => m.clone(),
        _ => format!("Snapmint request failed ({http})"),
    };
    let status = if ok_http { 400 } else { http };
    if status == 404 || code.as_deref() == Some("SNM0002") {
        return good;
    }
    if status == 401 || code.as_deref() == Some("SNM0001") {
        return result(false, "Snapmint didn't accept this merchant token. Check it, and that Sandbox or Live matches it.");
    }
    let message = match code {
        Some(c) => format!("{words} ({c})"),
        None => words,
    };
    result(false, format!("Could not reach Snapmint: {message}"))
}

/// `VelocityProvider.testConnection` (`velocityRequest`, basic auth of the API key and secret).
fn velocity(got: Result<Got, NetErr>) -> Value {
    let f = match got {
        Ok(f) => f,
        Err(NetErr::Timeout) => return result(false, "Could not reach Velocity: Velocity did not answer in 15s"),
        Err(NetErr::Failed(words)) => return result(false, format!("Could not reach Velocity: {words}")),
    };
    let http = f.status;
    let json = body_json(&f.text);
    let field = |k: &str| json.get(k).filter(|_| json.is_object());
    let ok_http = (200..300).contains(&http);
    let good = result(true, "Connected. Velocity accepted these keys.");
    if ok_http && field("success") != Some(&Value::Bool(false)) {
        return good;
    }
    let words = match (field("message"), field("error")) {
        (Some(Value::String(m)), _) if !m.is_empty() => m.clone(),
        (_, Some(Value::String(e))) if !e.is_empty() => e.clone(),
        _ => format!("Velocity request failed ({http})"),
    };
    let status = if ok_http { 400 } else { http };
    if status == 404 || status == 422 || status == 400 {
        return good;
    }
    if status == 401 || status == 403 {
        return result(false, "Velocity didn't accept these keys. Check the Merchant ID, API key and API secret, and that Sandbox or Live matches them.");
    }
    result(false, format!("Could not reach Velocity: {words}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn base36_and_join() {
        assert!(super::now36().chars().all(|c| c.is_ascii_alphanumeric()));
        let u = super::join("http://127.0.0.1:4659/x", "/v1/a").ok().unwrap();
        assert_eq!(u.as_str(), "http://127.0.0.1:4659/v1/a");
    }
}
