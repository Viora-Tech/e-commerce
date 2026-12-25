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

/// 200 with the procedure's output.
pub fn ok(v: &V) -> Response {
    let mut meta = Vec::new();
    let json = encode(v, &mut Vec::new(), &mut meta);
    respond(StatusCode::OK, wire(json, meta))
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
