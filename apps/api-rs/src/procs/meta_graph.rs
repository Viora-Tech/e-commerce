//! The Meta Graph API as the Pixels app calls it (packages/core/src/pixels/meta.ts): one request
//! with a timeout, Meta's error body sorted into retry / auth / fail, and the token scrubbed from
//! any message kept. The host is `META_GRAPH_BASE_URL` (the parity tool's local fake), else
//! graph.facebook.com; TS reads the same env (pixels/meta.ts `META_GRAPH`).
use super::outside::{self, Opts};
use serde_json::Value;
use std::time::Duration;

/// `META_GRAPH_VERSION` (core/src/sales-channels/graph-version.ts).
pub(super) const VERSION: &str = "v26.0";

/// `META_GRAPH`: `<base>/<version>`.
pub(super) fn graph() -> String {
    let base = std::env::var("META_GRAPH_BASE_URL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://graph.facebook.com".into());
    format!("{base}/{VERSION}")
}

/// JS truthiness of a JSON value.
pub(super) fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `encodeURIComponent`.
pub(super) fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `new URLSearchParams(pairs).toString()` (built in a plain fn: the serializer is not `Send`).
pub(super) fn form(pairs: &[(&str, &str)]) -> String {
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in pairs {
        q.append_pair(k, v);
    }
    q.finish()
}

/// What `call` came back with: an answer (status, the JSON body or `{}`), or no answer.
pub(super) enum Answer {
    Got(u16, Value),
    Failed(&'static str),
}

/// `call(fetch, url, init, timeoutMs)`: the body read as JSON, `{}` when it is not JSON (or JSON
/// `null`). A timeout is "Meta did not answer in time", any other failure "Could not reach Meta".
pub(super) async fn call(method: &str, url: &str, headers: &[(&str, String)], body: Option<&str>, timeout_ms: u64) -> Answer {
    // Bun's fetch sends `accept: */*` when the caller names none.
    let mut hs: Vec<(&str, String)> = vec![("accept", "*/*".to_string())];
    hs.extend(headers.iter().map(|(k, v)| (*k, v.clone())));
    let opts = Opts { headers: &hs, timeout: Duration::from_millis(timeout_ms), max_redirects: 0, allow_http: true };
    let started = tokio::time::Instant::now();
    let f = match outside::plain_send(method, url, body, &opts).await {
        Ok(f) => f,
        Err(_) => {
            let timed_out = started.elapsed() >= Duration::from_millis(timeout_ms);
            return Answer::Failed(if timed_out { "Meta did not answer in time" } else { "Could not reach Meta" });
        }
    };
    let status = f.status;
    let left = Duration::from_millis(timeout_ms).saturating_sub(started.elapsed());
    let bytes = match tokio::time::timeout(left, f.res.bytes()).await {
        Ok(Ok(b)) => b,
        Ok(Err(_)) => return Answer::Got(status, Value::Object(Default::default())),
        Err(_) => return Answer::Failed("Meta did not answer in time"),
    };
    let body = match outside::json_of(&bytes) {
        Some(Value::Null) | None => Value::Object(Default::default()),
        Some(v) => v,
    };
    Answer::Got(status, body)
}

/// `classifyMetaError`.
pub(super) fn classify(status: u16, code: Option<i64>) -> &'static str {
    if matches!(code, Some(102) | Some(190)) || status == 401 {
        return "auth";
    }
    if matches!(code, Some(1) | Some(2) | Some(4) | Some(17) | Some(32) | Some(341) | Some(613)) {
        return "retry";
    }
    if status == 429 || status >= 500 || status == 0 {
        return "retry";
    }
    "fail"
}

/// `cleanMetaMessage(message, token)`: the token replaced, `access_token=` values hidden, cut to
/// 500 UTF-16 units (499 and an ellipsis). A message that would cut a surrogate pair hands back.
pub(super) fn clean(message: &str, token: Option<&str>) -> Result<String, String> {
    let mut m = message.to_string();
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        m = m.split(t).collect::<Vec<_>>().join("[token]");
    }
    let re = regex::Regex::new(r"access_token=[^&\s]+").expect("access_token re");
    // JS `\s` also takes a few Unicode spaces the regex crate's `\s` takes too; good enough for ASCII.
    if !m.is_ascii() {
        return Err("Meta message with non-ASCII text".into());
    }
    m = re.replace_all(&m, "access_token=[token]").to_string();
    if m.len() > 500 {
        return Ok(format!("{}…", &m[..499]));
    }
    Ok(m)
}

/// A failed send or check (`failure(...)` / a network failure): what callers read of it.
pub(super) struct Failure {
    pub status: u16,
    pub kind: &'static str,
    pub code: Option<i64>,
    pub message: String,
    pub fbtrace: Option<String>,
}

/// Meta's error body read the way TS reads it; odd shapes (a non-number code, a non-string
/// message or trace id) hand back.
pub(super) fn failure(status: u16, body: &Value, token: &str) -> Result<Failure, String> {
    let err = body.get("error").filter(|e| e.is_object());
    let code = match err.and_then(|e| e.get("code")) {
        None | Some(Value::Null) => None,
        Some(Value::Number(n)) => Some(n.as_i64().ok_or("Meta error code not an integer")?),
        Some(_) => return Err("Meta error code not a number".into()),
    };
    let message = match err.and_then(|e| e.get("message")) {
        None | Some(Value::Null) => format!("Meta answered {status}"),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err("Meta error message not a string".into()),
    };
    let trace = |v: Option<&Value>| -> Result<Option<String>, String> {
        match v {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            Some(_) => Err("fbtrace_id not a string".into()),
        }
    };
    let fbtrace = match trace(err.and_then(|e| e.get("fbtrace_id")))? {
        Some(t) => Some(t),
        None => trace(body.get("fbtrace_id"))?,
    };
    if body.get("error").is_some_and(|e| !e.is_object() && truthy(Some(e))) {
        return Err("Meta error not an object".into());
    }
    Ok(Failure { status, kind: classify(status, code), code, message: clean(&message, Some(token))?, fbtrace })
}

/// `sendMetaEvents`: POST the events to `/<pixelId>/events`. Ok((status, fbtrace)) on success.
pub(super) async fn send_events(pixel_id: &str, token: &str, events: Value, test_code: Option<&str>, timeout_ms: u64) -> Result<Result<(u16, Option<String>), Failure>, String> {
    let mut body = serde_json::Map::new();
    body.insert("data".into(), events);
    body.insert("access_token".into(), Value::String(token.into()));
    if let Some(c) = test_code.filter(|c| !c.is_empty()) {
        body.insert("test_event_code".into(), Value::String(c.into()));
    }
    let text = Value::Object(body).to_string();
    let url = format!("{}/{}/events", graph(), enc(pixel_id));
    match call("POST", &url, &[("content-type", "application/json".into())], Some(&text), timeout_ms).await {
        Answer::Failed(m) => Ok(Err(Failure { status: 0, kind: "retry", code: None, message: m.into(), fbtrace: None })),
        Answer::Got(status, b) => {
            if (200..300).contains(&status) && !truthy(b.get("error")) {
                let fbtrace = match b.get("fbtrace_id") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) => Some(s.clone()),
                    Some(_) => return Err("fbtrace_id not a string".into()),
                };
                Ok(Ok((status, fbtrace)))
            } else {
                Ok(Err(failure(status, &b, token)?))
            }
        }
    }
}

/// `verifyMetaToken`: `GET /<pixelId>?fields=id,name` with the token as a bearer. Ok(name).
pub(super) async fn verify_token(pixel_id: &str, token: &str) -> Result<Result<Option<String>, Failure>, String> {
    let url = format!("{}/{}?fields=id,name", graph(), enc(pixel_id));
    match call("GET", &url, &[("authorization", format!("Bearer {token}"))], None, 10_000).await {
        Answer::Failed(m) => Ok(Err(Failure { status: 0, kind: "retry", code: None, message: m.into(), fbtrace: None })),
        Answer::Got(status, b) => {
            if (200..300).contains(&status) && !truthy(b.get("error")) {
                match b.get("name") {
                    None | Some(Value::Null) => Ok(Ok(None)),
                    Some(Value::String(s)) => Ok(Ok(Some(s.clone()))),
                    Some(_) => Err("pixel name not a string".into()),
                }
            } else {
                Ok(Err(failure(status, &b, token)?))
            }
        }
    }
}
