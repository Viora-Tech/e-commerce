//! Each payment gateway's read-only `testConnection()` (the Connect page's "Test connection",
//! `payments.connect`'s key check and going Live): Razorpay (`orders.all({ count: 1 })`),
//! Cashfree (an order id that cannot exist), Snapmint (order status of one that cannot exist)
//! and Velocity (sessions of one that cannot exist). Hosts are each package's own, or the
//! `<GATEWAY>_BASE_URL` override the TS packages read too (tests: local fakes). Answers are
//! TS's words; a network failure whose words come from Bun's fetch hands back. Decentro hands
//! back.
use super::outside::{plain_send, Opts};
use super::pay_core::hand_back;
use super::R;
use serde_json::{json, Map, Value};
use std::time::Duration;

fn s<'a>(cfg: &'a Map<String, Value>, k: &str) -> &'a str {
    cfg.get(k).and_then(Value::as_str).unwrap_or("")
}

fn result(ok: bool, message: impl Into<String>) -> Value {
    json!({ "ok": ok, "message": message.into() })
}

fn base(env: &str, fallback: &str) -> String {
    std::env::var(env).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| fallback.to_string())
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
    if text.is_empty() {
        return json!({});
    }
    serde_json::from_str(text).unwrap_or_else(|_| json!({}))
}

/// The validated config's `testConnection()` result (`{ ok, message }`).
pub(super) async fn run(id: &str, cfg: &Map<String, Value>) -> R<Value> {
    match id {
        "razorpay" => razorpay(cfg).await,
        "cashfree" => cashfree(cfg).await,
        "snapmint" => snapmint(cfg).await,
        "velocity" => velocity(cfg).await,
        other => Err(hand_back(format!("testConnection for {other} is not ported"))),
    }
}

/// `RazorpayProvider.testConnection` through the razorpay SDK: `GET /v1/orders?count=1&skip=0`,
/// basic auth or the OAuth bearer token. SDK errors: a network failure has no `statusCode`.
async fn razorpay(cfg: &Map<String, Value>) -> R<Value> {
    let root = base("RAZORPAY_BASE_URL", "https://api.razorpay.com");
    let url = format!("{}/v1/orders?count=1&skip=0", root.trim_end_matches('/'));
    let token = s(cfg, "accessToken");
    let auth = if !token.is_empty() {
        format!("Bearer {token}")
    } else {
        use base64::Engine;
        format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", s(cfg, "keyId"), s(cfg, "keySecret"))))
    };
    let headers = [("authorization", auth), ("accept", "application/json, text/plain, */*".to_string())];
    let opts = Opts { headers: &headers, timeout: Duration::from_secs(60), max_redirects: 0, allow_http: true };
    let unreachable = || result(false, "Couldn't reach Razorpay. Try again in a minute.");
    let Ok(f) = plain_send("GET", &url, None, &opts).await else { return Ok(unreachable()) };
    let status = f.status;
    if (200..300).contains(&status) {
        return Ok(result(true, "Connected. Razorpay accepted these keys."));
    }
    if status == 401 {
        return Ok(result(false, "Razorpay didn't accept these keys. Copy the Key ID and Key secret again, both from the same mode (Test or Live)."));
    }
    let text = f.res.text().await.unwrap_or_default();
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    match body.pointer("/error/description") {
        None | Some(Value::Null) => Ok(result(false, "Couldn't reach Razorpay. Try again in a minute.")),
        Some(Value::String(d)) if d.is_empty() => Ok(result(false, "Couldn't reach Razorpay. Try again in a minute.")),
        Some(Value::String(d)) => Ok(result(false, format!("Couldn't reach Razorpay: {d}"))),
        Some(_) => Err(hand_back("razorpay error description not text")),
    }
}

/// `CashfreeProvider.testConnection` (`cashfreeRequest` GET `/orders/connection-test-<hex>`).
async fn cashfree(cfg: &Map<String, Value>) -> R<Value> {
    let host_default = if s(cfg, "mode") == "live" { "https://api.cashfree.com/pg" } else { "https://sandbox.cashfree.com/pg" };
    let host = base("CASHFREE_BASE_URL", host_default);
    let url = format!("{host}/orders/connection-test-{}", rand_hex(4)?);
    let headers = [
        ("x-client-id", s(cfg, "appId").to_string()),
        ("x-client-secret", s(cfg, "secretKey").to_string()),
        ("x-api-version", "2026-01-01".to_string()),
        ("content-type", "application/json".to_string()),
    ];
    let opts = Opts { headers: &headers, timeout: Duration::from_secs(15), max_redirects: 0, allow_http: true };
    let ok = || result(true, "Connected. Cashfree accepted these keys.");
    let f = match plain_send("GET", &url, None, &opts).await {
        Ok(f) => f,
        Err(e) if e.0 == "timeout" => return Ok(result(false, "Could not reach Cashfree: Cashfree did not answer in 15s")),
        Err(_) => return Err(hand_back("cashfree: network failure (Bun's own words)")),
    };
    let status = f.status;
    let text = f.res.text().await.map_err(|_| hand_back("cashfree: body read failed"))?;
    if (200..300).contains(&status) {
        return Ok(ok());
    }
    if status == 404 {
        return Ok(ok());
    }
    if status == 401 || status == 403 {
        return Ok(result(false, "Cashfree didn't accept these keys. Check the App ID and Secret key, and that Test or Live matches the keys."));
    }
    let json = body_json(&text);
    let message = match json.get("message") {
        None | Some(Value::Null) => format!("Cashfree request failed ({status})"),
        Some(Value::String(m)) => m.clone(),
        Some(_) => return Err(hand_back("cashfree message not text")),
    };
    Ok(result(false, format!("Could not reach Cashfree: {message}")))
}

/// `SnapmintProvider.testConnection` (`snapmintRequest` on the api host, bearer merchant token).
async fn snapmint(cfg: &Map<String, Value>) -> R<Value> {
    let host_default = if s(cfg, "mode") == "live" { "https://api.snapmint.com" } else { "https://sandboxapi.snapmint.com" };
    let mut url = join(&base("SNAPMINT_BASE_URL", host_default), "/v1/merchants/orders/order_status")?;
    url.query_pairs_mut().append_pair("order_id", &format!("connection-test-{}", now36()));
    let headers = [
        ("accept", "application/json".to_string()),
        ("content-type", "application/json".to_string()),
        ("authorization", format!("Bearer {}", s(cfg, "merchantToken"))),
    ];
    let opts = Opts { headers: &headers, timeout: Duration::from_secs(15), max_redirects: 0, allow_http: true };
    let f = match plain_send("GET", url.as_str(), None, &opts).await {
        Ok(f) => f,
        Err(e) if e.0 == "timeout" => return Ok(result(false, "Could not reach Snapmint: Snapmint did not answer in 15s")),
        Err(_) => return Err(hand_back("snapmint: network failure (Bun's own words)")),
    };
    let http = f.status;
    let text = f.res.text().await.map_err(|_| hand_back("snapmint: body read failed"))?;
    let json = body_json(&text);
    let field = |k: &str| json.get(k).filter(|_| json.is_object());
    let says_error = matches!(field("status"), Some(Value::String(st)) if st.to_lowercase() == "error");
    let ok_http = (200..300).contains(&http);
    let good = result(true, "Connected. Snapmint accepted this merchant token.");
    if ok_http && !says_error {
        return Ok(good);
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
        return Ok(good);
    }
    if status == 401 || code.as_deref() == Some("SNM0001") {
        return Ok(result(false, "Snapmint didn't accept this merchant token. Check it, and that Sandbox or Live matches it."));
    }
    let message = match code {
        Some(c) => format!("{words} ({c})"),
        None => words,
    };
    Ok(result(false, format!("Could not reach Snapmint: {message}")))
}

/// `VelocityProvider.testConnection` (`velocityRequest`, basic auth of the API key and secret).
async fn velocity(cfg: &Map<String, Value>) -> R<Value> {
    use base64::Engine;
    let host_default = if s(cfg, "mode") == "live" { "https://loki.velocity.in" } else { "https://loki.stagingvelocity.in" };
    let url = join(&base("VELOCITY_BASE_URL", host_default), &format!("/merchant/api/orders/connection-test-{}/sessions", now36()))?;
    let (key, secret) = (s(cfg, "apiKey").trim().to_string(), s(cfg, "apiSecret").to_string());
    let headers = [
        ("accept", "application/json".to_string()),
        ("content-type", "application/json".to_string()),
        ("authorization", format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{key}:{secret}")))),
        ("x-merchant-id", s(cfg, "merchantId").trim().to_string()),
    ];
    let opts = Opts { headers: &headers, timeout: Duration::from_secs(15), max_redirects: 0, allow_http: true };
    let f = match plain_send("GET", url.as_str(), None, &opts).await {
        Ok(f) => f,
        Err(e) if e.0 == "timeout" => return Ok(result(false, "Could not reach Velocity: Velocity did not answer in 15s")),
        Err(_) => return Err(hand_back("velocity: network failure (Bun's own words)")),
    };
    let http = f.status;
    let text = f.res.text().await.map_err(|_| hand_back("velocity: body read failed"))?;
    let json = body_json(&text);
    let field = |k: &str| json.get(k).filter(|_| json.is_object());
    let ok_http = (200..300).contains(&http);
    let good = result(true, "Connected. Velocity accepted these keys.");
    if ok_http && field("success") != Some(&Value::Bool(false)) {
        return Ok(good);
    }
    let words = match (field("message"), field("error")) {
        (Some(Value::String(m)), _) if !m.is_empty() => m.clone(),
        (_, Some(Value::String(e))) if !e.is_empty() => e.clone(),
        _ => format!("Velocity request failed ({http})"),
    };
    let status = if ok_http { 400 } else { http };
    if status == 404 || status == 422 || status == 400 {
        return Ok(good);
    }
    if status == 401 || status == 403 {
        return Ok(result(false, "Velocity didn't accept these keys. Check the Merchant ID, API key and API secret, and that Sandbox or Live matches them."));
    }
    Ok(result(false, format!("Could not reach Velocity: {words}")))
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
