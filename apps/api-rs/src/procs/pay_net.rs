//! Outside requests of the payment procedures (gateway key checks, Razorpay OAuth tokens and
//! webhooks), and the JS value rules their answers are read with.
//!
//! The owner's rule: nothing hands back once a request reached a gateway. Everything that could
//! hand back is checked before `send` (`header_ok`, a URL that parses); after it every outcome is
//! answered here. A failed request carries the words Bun's `fetch` throws, which TS shows the
//! merchant inside its own sentence ("Could not reach Cashfree: …"), as seen against a closed
//! local port and a host that does not resolve:
//! - connection refused: `ECONNREFUSED: Unable to connect. Is the computer able to access the url?`
//! - name not found: `getaddrinfo ENOTFOUND <host>`
//! - anything else (reset, closed early, TLS): `ECONNRESET: The socket connection was closed
//!   unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()`
//!
//! A timeout is the caller's own words (each package aborts and says "did not answer in 15s").
use serde_json::Value;
use std::sync::OnceLock;
use std::time::Duration;

pub(super) const BUN_REFUSED: &str = "ECONNREFUSED: Unable to connect. Is the computer able to access the url?";
pub(super) const BUN_RESET: &str = "ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()";

/// The status and the body as `res.text()` reads it (invalid UTF-8 replaced, as JS decodes).
pub(super) struct Got {
    pub status: u16,
    pub text: String,
}

pub(super) enum NetErr {
    /// No answer before the caller's timeout (headers and body together, like TS's abort timer).
    Timeout,
    /// Bun's words for the failure.
    Failed(String),
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap_or_default())
}

/// A header value `fetch` and reqwest both send as is (visible ASCII, space, tab). Callers check
/// every value before the first request and hand back otherwise.
pub(super) fn header_ok(v: &str) -> bool {
    reqwest::header::HeaderValue::from_str(v).is_ok()
}

fn bun_words(e: &reqwest::Error, host: &str) -> String {
    let mut src: Option<&(dyn std::error::Error + 'static)> = Some(e);
    let mut text = String::new();
    while let Some(s) = src {
        if let Some(io) = s.downcast_ref::<std::io::Error>() {
            if io.kind() == std::io::ErrorKind::ConnectionRefused {
                return BUN_REFUSED.to_string();
            }
        }
        text.push_str(&format!("{s:?} "));
        src = s.source();
    }
    let lower = text.to_lowercase();
    if e.is_connect() && (lower.contains("dns error") || lower.contains("failed to lookup") || lower.contains("no such host")) {
        return format!("getaddrinfo ENOTFOUND {host}");
    }
    if e.is_connect() && lower.contains("refused") {
        return BUN_REFUSED.to_string();
    }
    BUN_RESET.to_string()
}

/// One request; never follows a redirect. Header values must have passed `header_ok`.
pub(super) async fn send(method: &str, url: &str, headers: &[(&str, String)], body: Option<String>, timeout: Duration) -> Result<Got, NetErr> {
    let host = url::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
    let m = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
    super::sent_out::mark_method(&m);
    let mut req = client().request(m, url);
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let work = async {
        let res = req.send().await?;
        let status = res.status().as_u16();
        let bytes = res.bytes().await?;
        Ok::<_, reqwest::Error>(Got { status, text: String::from_utf8_lossy(&bytes).into_owned() })
    };
    match tokio::time::timeout(timeout, work).await {
        Err(_) => Err(NetErr::Timeout),
        Ok(Ok(g)) => Ok(g),
        Ok(Err(e)) if e.is_timeout() => Err(NetErr::Timeout),
        Ok(Err(e)) => Err(NetErr::Failed(bun_words(&e, &host))),
    }
}

/// `await res.json().catch(() => ({}))` and the packages' `text ? JSON.parse(text) : {}`.
pub(super) fn json_or_empty(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::Object(Default::default()))
}

/// JS truthiness of a JSON value.
pub(super) fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// JS `String(n)` for a finite number.
pub(super) fn js_number(f: f64) -> String {
    if f == 0.0 {
        return "0".into();
    }
    if f.fract() == 0.0 && f.abs() < 1e21 {
        return format!("{f:.0}");
    }
    let a = f.abs();
    if (1e-6..1e21).contains(&a) {
        return format!("{f}");
    }
    let s = format!("{f:e}");
    match s.split_once('e') {
        Some((m, e)) if !e.starts_with('-') => format!("{m}e+{e}"),
        _ => s,
    }
}

/// JS `String(v)` of a JSON value (`${v}` in a template, `new Error(v).message`).
pub(super) fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => match (n.as_i64(), n.as_u64(), n.as_f64()) {
            (Some(i), _, _) if (i.unsigned_abs()) < (1u64 << 53) => i.to_string(),
            (_, Some(u), _) if u < (1u64 << 53) => u.to_string(),
            (_, _, Some(f)) => js_number(f),
            _ => n.to_string(),
        },
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// JS `Number(v)` (NaN as None).
pub(super) fn js_to_number(v: &Value) -> Option<f64> {
    match v {
        Value::Null => Some(0.0),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        Value::Number(n) => n.as_f64(),
        Value::String(s) => {
            let t = super::input::js_trim(s);
            if t.is_empty() {
                return Some(0.0);
            }
            let ok = t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-'));
            if !ok {
                return None;
            }
            t.parse::<f64>().ok().filter(|f| f.is_finite())
        }
        Value::Array(a) if a.is_empty() => Some(0.0),
        Value::Array(a) if a.len() == 1 => js_to_number(&Value::String(js_string(&a[0]))),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn js_string_like_js() {
        assert_eq!(super::js_string(&json!(5)), "5");
        assert_eq!(super::js_string(&json!(1.5)), "1.5");
        assert_eq!(super::js_string(&json!(1e21)), "1e+21");
        assert_eq!(super::js_string(&json!([1, null, "a"])), "1,,a");
        assert_eq!(super::js_string(&json!({"a": 1})), "[object Object]");
        assert_eq!(super::js_string(&json!(true)), "true");
        assert!(!super::js_truthy(&json!(0)));
        assert!(super::js_truthy(&json!([])));
        assert_eq!(super::js_to_number(&json!(" 12 ")), Some(12.0));
        assert_eq!(super::js_to_number(&json!("x")), None);
    }
}
