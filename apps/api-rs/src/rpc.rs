//! The oRPC RPC wire format (`@orpc/server/fetch` RPCHandler, StandardRPCJsonSerializer), so
//! api-rs answers `/api/rpc/<path>` byte-compatible with the admin's route:
//!
//! - request: POST body `{"json": <input>, "meta": [...]}` (GET: `?data=` the same JSON);
//! - success: 200 `{"json": <output>, "meta": [[1, "placedAt"], [1, "items", 0, "at"]]}` where
//!   meta type 1 marks a `Date` (ISO string with milliseconds, like `toISOString`); no dates, no
//!   `meta` key at all (like TS);
//! - error: `{"json": {"defined": false, "code", "status", "message", "data"?}}`
//!   with the error's HTTP status.
//!
//! Output values are built as [`V`], which keeps dates apart from strings so the meta list can
//! be written.
use axum::{
    body::Body,
    http::{header, HeaderValue, StatusCode},
    response::Response,
};
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{json, Map, Value};

/// An output value. `Date` serialises as an ISO string plus a meta entry; `J` is JSON as stored
/// (jsonb columns), passed through untouched.
#[derive(Debug, Clone)]
pub enum V {
    Null,
    Bool(bool),
    I(i64),
    F(f64),
    S(String),
    Date(DateTime<Utc>),
    A(Vec<V>),
    O(Vec<(String, V)>),
    J(Value),
    /// A `File` the procedure returns: TS answers the call as multipart form data (see [`ok`]).
    File(std::sync::Arc<FileOut>),
}

/// A file result: its name, its `type` as `new File([...], name, { type })` keeps it, the bytes.
#[derive(Debug)]
pub struct FileOut {
    pub name: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}

impl V {
    /// `new File([bytes], name, { type })`: the type is lowercased, or dropped when it holds a
    /// character outside U+0020..U+007E (the Blob constructor's rule).
    pub fn file(name: impl Into<String>, mime: &str, bytes: Vec<u8>) -> V {
        let mime = if mime.chars().all(|c| (' '..='~').contains(&c)) { mime.to_ascii_lowercase() } else { String::new() };
        V::File(std::sync::Arc::new(FileOut { name: name.into(), mime, bytes }))
    }
}

impl V {
    pub fn obj() -> Obj {
        Obj(Vec::new())
    }
}

/// Builder for an object, keys in insertion order (like the TS object literal).
pub struct Obj(Vec<(String, V)>);
impl Obj {
    pub fn set(mut self, k: &str, v: impl Into<V>) -> Self {
        self.0.push((k.to_string(), v.into()));
        self
    }
    pub fn build(self) -> V {
        V::O(self.0)
    }
}

impl From<bool> for V {
    fn from(b: bool) -> V {
        V::Bool(b)
    }
}
impl From<i64> for V {
    fn from(n: i64) -> V {
        V::I(n)
    }
}
impl From<i32> for V {
    fn from(n: i32) -> V {
        V::I(n as i64)
    }
}
impl From<String> for V {
    fn from(s: String) -> V {
        V::S(s)
    }
}
impl From<&str> for V {
    fn from(s: &str) -> V {
        V::S(s.to_string())
    }
}
impl From<DateTime<Utc>> for V {
    fn from(d: DateTime<Utc>) -> V {
        V::Date(d)
    }
}
impl From<Value> for V {
    fn from(j: Value) -> V {
        V::J(j)
    }
}
impl From<Vec<V>> for V {
    fn from(a: Vec<V>) -> V {
        V::A(a)
    }
}
impl<T: Into<V>> From<Option<T>> for V {
    fn from(o: Option<T>) -> V {
        match o {
            Some(v) => v.into(),
            None => V::Null,
        }
    }
}

/// JS `Date.prototype.toISOString`: milliseconds, `Z`. Postgres keeps microseconds; Drizzle
/// builds the Date from the string, which drops (truncates) the sub-millisecond part.
pub fn iso(d: &DateTime<Utc>) -> String {
    let ms = d.timestamp_subsec_millis();
    let t = d.with_nanosecond_floor(ms);
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}

trait FloorMs {
    fn with_nanosecond_floor(&self, ms: u32) -> DateTime<Utc>;
}
impl FloorMs for DateTime<Utc> {
    fn with_nanosecond_floor(&self, ms: u32) -> DateTime<Utc> {
        use chrono::Timelike;
        self.with_nanosecond(ms * 1_000_000).unwrap_or(*self)
    }
}

fn num_f(f: f64) -> Value {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 9.0e15 {
        json!(f as i64)
    } else {
        serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// Walks `v` into its JSON and the meta entries for its dates.
pub fn encode(v: &V, path: &mut Vec<Value>, meta: &mut Vec<Value>) -> Value {
    match v {
        V::Null => Value::Null,
        V::Bool(b) => Value::Bool(*b),
        V::I(n) => json!(n),
        V::F(f) => num_f(*f),
        V::S(s) => Value::String(s.clone()),
        V::J(j) => j.clone(),
        // `JSON.stringify(file)` is `{}`; the bytes travel as their own form part.
        V::File(_) => json!({}),
        V::Date(d) => {
            let mut m = vec![json!(1)];
            m.extend(path.iter().cloned());
            meta.push(Value::Array(m));
            Value::String(iso(d))
        }
        V::A(items) => Value::Array(
            items
                .iter()
                .enumerate()
                .map(|(i, x)| {
                    path.push(json!(i));
                    let out = encode(x, path, meta);
                    path.pop();
                    out
                })
                .collect(),
        ),
        V::O(fields) => {
            let mut m = Map::new();
            for (k, x) in fields {
                path.push(Value::String(k.clone()));
                let out = encode(x, path, meta);
                path.pop();
                m.insert(k.clone(), out);
            }
            Value::Object(m)
        }
    }
}

/// The answer of a procedure that returns nothing (`undefined`): oRPC sends the body `{}`.
pub const UNDEFINED: &str = "\u{0}api-rs:undefined";

pub fn undefined() -> V {
    V::S(UNDEFINED.to_string())
}

/// `{json, meta}`, with `meta` left out when empty, like `StandardRPCSerializer` (it sets an
/// empty meta to `undefined`, which JSON drops).
pub fn wire(json: Value, meta: Vec<Value>) -> Value {
    if meta.is_empty() && json.as_str() == Some(UNDEFINED) {
        return json!({});
    }
    if meta.is_empty() {
        json!({ "json": json })
    } else {
        json!({ "json": json, "meta": meta })
    }
}

fn respond(status: StatusCode, body: Value) -> Response {
    let mut r = Response::new(Body::from(body.to_string()));
    *r.status_mut() = status;
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// 200 with the procedure's output. An output holding a `File` goes as oRPC's
/// `StandardRPCSerializer` sends it: form data with the field `data` =
/// `{"json", "meta"?, "maps"}` (`maps`: where each file sat) and one field per file, `"0"`, `"1"`...
pub fn ok(v: &V) -> Response {
    let mut meta = Vec::new();
    let json = encode(v, &mut Vec::new(), &mut meta);
    let mut found = Vec::new();
    files_in(v, &mut Vec::new(), &mut found);
    if found.is_empty() {
        return respond(StatusCode::OK, wire(json, meta));
    }
    let mut data = Map::new();
    data.insert("json".into(), json);
    if !meta.is_empty() {
        data.insert("meta".into(), Value::Array(meta));
    }
    data.insert("maps".into(), Value::Array(found.iter().map(|(p, _)| Value::Array(p.clone())).collect()));
    let boundary = boundary(&found);
    let mut body: Vec<u8> = Vec::new();
    body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"data\"\r\n\r\n").as_bytes());
    body.extend_from_slice(Value::Object(data).to_string().as_bytes());
    body.extend_from_slice(b"\r\n");
    for (i, (_, f)) in found.iter().enumerate() {
        let mime = if f.mime.is_empty() { "application/octet-stream" } else { f.mime.as_str() };
        body.extend_from_slice(
            format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{i}\"; filename=\"{}\"\r\nContent-Type: {mime}\r\n\r\n", form_escape(&f.name)).as_bytes(),
        );
        body.extend_from_slice(&f.bytes);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = StatusCode::OK;
    if let Ok(v) = HeaderValue::from_str(&format!("multipart/form-data; boundary={boundary}")) {
        r.headers_mut().insert(header::CONTENT_TYPE, v);
    }
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// The files in an output with their paths, in the order the serializer meets them.
fn files_in<'a>(v: &'a V, path: &mut Vec<Value>, out: &mut Vec<(Vec<Value>, &'a FileOut)>) {
    match v {
        V::File(f) => out.push((path.clone(), f)),
        V::A(items) => {
            for (i, x) in items.iter().enumerate() {
                path.push(json!(i));
                files_in(x, path, out);
                path.pop();
            }
        }
        V::O(fields) => {
            for (k, x) in fields {
                path.push(Value::String(k.clone()));
                files_in(x, path, out);
                path.pop();
            }
        }
        _ => {}
    }
}

/// Whether an output holds a file (a batch cannot carry one).
pub fn has_file(v: &V) -> bool {
    let mut found = Vec::new();
    files_in(v, &mut Vec::new(), &mut found);
    !found.is_empty()
}

/// The form field quoting browsers and Bun use: `"` CR LF percent-encoded.
fn form_escape(s: &str) -> String {
    s.replace('"', "%22").replace('\r', "%0D").replace('\n', "%0A")
}

/// A boundary no file holds: a hash of the time, a counter and the contents.
fn boundary(found: &[(Vec<Value>, &FileOut)]) -> String {
    use sha2::{Digest, Sha256};
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    for attempt in 0u8..8 {
        let mut h = Sha256::new();
        h.update(Utc::now().timestamp_nanos_opt().unwrap_or(0).to_le_bytes());
        h.update(N.fetch_add(1, std::sync::atomic::Ordering::Relaxed).to_le_bytes());
        h.update([attempt]);
        for (_, f) in found {
            h.update(&f.bytes[..f.bytes.len().min(4096)]);
        }
        let hex: String = h.finalize().iter().take(16).map(|b| format!("{b:02x}")).collect();
        let b = format!("----apirsFormBoundary{hex}");
        if !found.iter().any(|(_, f)| f.bytes.windows(b.len()).any(|w| w == b.as_bytes())) {
            return b;
        }
    }
    "----apirsFormBoundaryfallback0000000000000000".into()
}

/// A deliberate error, shaped like an `ORPCError` the TS procedure would throw.
#[derive(Debug, Clone)]
pub struct RpcError {
    pub code: &'static str,
    pub status: u16,
    pub message: String,
    pub data: Option<Value>,
}

impl RpcError {
    pub fn new(code: &'static str, status: u16, message: impl Into<String>) -> Self {
        RpcError { code, status, message: message.into(), data: None }
    }
    pub fn with_data(mut self, data: Value) -> Self {
        self.data = Some(data);
        self
    }
    pub fn unauthorized(message: &str) -> Self {
        Self::new("UNAUTHORIZED", 401, message)
    }
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new("FORBIDDEN", 403, message)
    }
}

pub fn error(e: &RpcError) -> Response {
    let mut body = json!({
        "defined": false,
        "code": e.code,
        "status": e.status,
        "message": e.message,
    });
    if let Some(d) = &e.data {
        body["data"] = d.clone();
    }
    respond(
        StatusCode::from_u16(e.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        wire(body, vec![]),
    )
}

/// What api-rs answers when it cannot answer exactly like TS: an unported procedure, an input
/// it does not take, or a call whose TS path would write (session refresh, membership heal,
/// approval queue). The proxy then sends the same request to the TS route; nothing was done.
pub fn fallback(reason: &str) -> Response {
    let mut r = Response::new(Body::from(format!("api-rs fallback: {reason}")));
    *r.status_mut() = StatusCode::NOT_IMPLEMENTED;
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("fallback"));
    if let Ok(v) = HeaderValue::from_str(reason) {
        r.headers_mut().insert("x-api-rs-reason", v);
    }
    r
}

/// The outcome of a procedure.
pub enum Out {
    Ok(V),
    Err(RpcError),
    Fallback(String),
}

impl From<RpcError> for Out {
    fn from(e: RpcError) -> Out {
        Out::Err(e)
    }
}

/// The answer as (status, extra headers, body) for one item of a batch response: the body is
/// the JSON the single call would send, or the fallback text.
pub fn parts(o: &Out) -> (u16, Vec<(&'static str, String)>, Value) {
    match o {
        // oRPC's batch answers a file with a 500 ("Batch responses do not support file/blob");
        // the admin's hook would take that as the answer, so the item goes back to TS instead.
        Out::Ok(v) if has_file(v) => {
            let r = "a file result inside a batch: TS answers it";
            (501, vec![("x-api-rs", "fallback".to_string()), ("x-api-rs-reason", r.to_string())], Value::String(format!("api-rs fallback: {r}")))
        }
        Out::Ok(v) => {
            let mut meta = Vec::new();
            let json = encode(v, &mut Vec::new(), &mut meta);
            (200, vec![], wire(json, meta))
        }
        Out::Err(e) => {
            let mut body = json!({
                "defined": false,
                "code": e.code,
                "status": e.status,
                "message": e.message,
            });
            if let Some(d) = &e.data {
                body["data"] = d.clone();
            }
            (e.status, vec![], wire(body, vec![]))
        }
        Out::Fallback(r) => (
            501,
            vec![("x-api-rs", "fallback".to_string()), ("x-api-rs-reason", r.clone())],
            Value::String(format!("api-rs fallback: {r}")),
        ),
    }
}

pub fn into_response(o: Out) -> Response {
    match o {
        Out::Ok(v) => ok(&v),
        Out::Err(e) => error(&e),
        Out::Fallback(r) => fallback(&r),
    }
}

/// The request's input: `json` of the body. A non-empty `meta` (a Date, BigInt, Set ... in the
/// input) is not something the ported procedures take, so it is a fallback.
pub fn input_of(body: &[u8]) -> Result<Value, String> {
    if body.is_empty() {
        return Ok(Value::Null);
    }
    let v: Value = serde_json::from_slice(body).map_err(|_| "body is not JSON".to_string())?;
    if let Some(m) = v.get("meta") {
        if m.as_array().map(|a| !a.is_empty()).unwrap_or(true) {
            return Err("input meta".into());
        }
    }
    Ok(v.get("json").cloned().unwrap_or(Value::Null))
}
