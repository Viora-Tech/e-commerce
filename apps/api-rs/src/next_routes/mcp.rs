//! `/api/mcp/<store>`: the store's MCP server (Settings → MCP & API), group `mcp`.
//! TS: `apps/admin/src/app/api/mcp/[store]/route.ts` → `handleMcpRequest`
//! (packages/api/src/mcp/server.ts, tools.ts, admin-actions.ts, action-catalogue.ts).
//!
//! Streamable HTTP, stateless: one JSON-RPC message (or a batch) per POST, a JSON answer. What
//! api-rs answers, in TS order:
//! - `OPTIONS` 204 and `GET` / `DELETE` 405 (`allow: POST`), every answer with `OAUTH_CORS`.
//! - `Authorization: Bearer` (`/^Bearer\s+(\S+)$/i`, `v1::bearer`), else 401 with the
//!   protected-resource metadata link; `authenticateApiToken` (`v1::authenticate`: `kmc_live_` /
//!   `kmo_`, revoked, member gone, touch once a minute) and the token's store must be the
//!   address's slug (lowercased), else 401 `invalid_token`. An expired token hands back (TS notes
//!   a "token expired" row for access tokens).
//! - The rate limit: `ratelimit:api:<grantId>`, 120 a minute (`v1::rate_hit`), 429 with the
//!   JSON-RPC error and `retry-after`. A hit api-rs counted and then handed back is taken out.
//! - The body: a message or a batch of 1-20; each message checked like `RpcRequestSchema`;
//!   notifications get nothing (202 when nothing is left to say).
//! - Methods: `initialize`, `ping`, `tools/list` (tool catalogue byte for byte from
//!   `mcp.json`, written by `tools/mcp_gen.ts`), `resources/list`, `prompts/list`, unknown method,
//!   and `tools/call`:
//!   - `searchActions` / `describeAction`: the catalogue, then the read row.
//!   - `runAction`: every refusal (unknown path, too large, outside the grant, changes off) with
//!     its `blocked` row; a read that `/api/v1` also answers (`v1_list.rs`, ported as a read) runs
//!     through `v1::run` as the token's member (no headers, like TS's `new Headers()`), its
//!     answer shaped like `shape()`, a procedure refusal logged `blocked`. A write api-rs has
//!     ported as a write runs now the same way (`run_write`, 3 Jan 2027: shaped before the commit,
//!     so a hand-back writes nothing). Sensitive actions (AI approvals queue), the two
//!     `SENSITIVE_WHEN` writes and a role with approval ticks hand back.
//!   - The read tools (`salesSummary` … `analyticsQuery`): the Ask AI tools of
//!     `procs::askai_reads_*`, input through the tool's zod program, then the read row.
//!   - `customerDetails` while "Let clients read customer details" is off: the `blocked` row; on,
//!     it hands back. A change tool (`proposeDiscount` …) the grant lacks: "There is no tool…";
//!     while changes are off: the `blocked` row; on, it hands back (proposal + approval run on TS).
//! Also the two OAuth metadata documents (`GET /.well-known/oauth-authorization-server`,
//! `GET /.well-known/oauth-protected-resource/api/mcp/{store}`), same group.
//! Anything else hands back (`501 x-api-rs: fallback`), before any row is written: a zod failure
//! (TS's issue text is TS's), a batch holding a `tools/call`, a body that is not plain JSON,
//! a non-INR / non-India-time store's read tool, no `ADMIN_URL` or `REDIS_URL` on api-rs.
use super::v1::{self, Principal};
use super::{enabled, off};
use crate::auth::Session;
use crate::rpc::{self, Out, V};
use crate::AppState;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use serde_json::{json, Map, Value};
use std::sync::Arc;

pub const GROUP: &str = "mcp";

/// The admin's default body limit; a bigger body hands back.
const BODY_MAX: usize = 4 * 1024 * 1024;
const SEARCH_LIMIT: usize = 20;
const MAX_INPUT_CHARS: usize = 32_000;
const MAX_RESULT_CHARS: usize = 20_000;
const CHANGES_OFF: &str = "\"Allow AI clients to make changes\" is off in Settings → MCP & API.";
/// `SENSITIVE_WHEN` (packages/api/src/mcp/action-catalogue.ts): writes `kindForInput` turns
/// sensitive for some inputs (cancelling an order, deleting products). They always hand back.
const SENSITIVE_WHEN: &[&str] = &["orders.setStatus", "products.bulk"];
const CUSTOMERS_OFF: &str = "\"Let clients read customer details\" is off in Settings → MCP & API.";
const CORS: [(&str, &str); 4] = [
    ("access-control-allow-origin", "*"),
    ("access-control-allow-methods", "GET, POST, OPTIONS"),
    ("access-control-allow-headers", "authorization, content-type, mcp-protocol-version"),
    ("access-control-expose-headers", "www-authenticate"),
];

/// `mcp.json` (tools/mcp_gen.ts), parsed once.
fn data() -> &'static Value {
    static D: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    D.get_or_init(|| serde_json::from_str(include_str!("mcp.json")).expect("mcp.json"))
}

/// A hand-back reason; `Err` everywhere below means "TS answers this request".
type Back = String;

fn respond(status: u16, body: Option<String>, extra: &[(&'static str, String)]) -> Response {
    let mut r = Response::new(match &body {
        Some(b) => axum::body::Body::from(b.clone()),
        None => axum::body::Body::empty(),
    });
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let h = r.headers_mut();
    if body.is_some() {
        h.insert("content-type", HeaderValue::from_static("application/json"));
    }
    for (k, v) in extra {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.insert(*k, v);
        }
    }
    for (k, v) in CORS {
        h.insert(k, HeaderValue::from_static(v));
    }
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

fn fail(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn ok(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Names a plain JS object answers through its prototype (`obj[name]` is never undefined).
fn proto_key(k: &str) -> bool {
    matches!(
        k,
        "constructor" | "__proto__" | "toString" | "toLocaleString" | "valueOf" | "hasOwnProperty" | "isPrototypeOf"
            | "propertyIsEnumerable" | "__defineGetter__" | "__defineSetter__" | "__lookupGetter__" | "__lookupSetter__"
    )
}

/// `/api/mcp/{store}`, every method.
pub async fn handle(
    State(st): State<Arc<AppState>>,
    method: Method,
    slug: Result<Path<String>, axum::extract::rejection::PathRejection>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !enabled(GROUP) {
        return off(GROUP);
    }
    if method == Method::OPTIONS {
        return respond(204, None, &[]);
    }
    if method == Method::GET || method == Method::DELETE {
        return respond(405, None, &[("allow", "POST".to_string())]);
    }
    if method != Method::POST {
        return rpc::fallback("mcp: Next answers this method itself");
    }
    let Ok(Path(slug)) = slug else {
        return rpc::fallback("mcp: store segment does not decode");
    };
    match post(&st, &slug, &headers, &body).await {
        Ok(r) => r,
        Err(why) => rpc::fallback(&format!("mcp: {why}")),
    }
}

/// `GET /.well-known/oauth-authorization-server` (RFC 8414, `authorizationServerMetadata`):
/// where MCP clients find sign-in, token, registration and revocation. `Response.json` with
/// `OAUTH_CORS`. Other methods hand back (Next answers them itself).
pub async fn authorization_server(method: Method) -> Response {
    if !enabled(GROUP) {
        return off(GROUP);
    }
    if method != Method::GET {
        return rpc::fallback("mcp: Next answers this method of the metadata route itself");
    }
    let Some(origin) = admin_origin() else { return rpc::fallback("mcp: no ADMIN_URL on api-rs") };
    let scopes: Vec<Value> = data()["apiAreas"]
        .as_array()
        .map(|a| a.iter().filter_map(Value::as_str).flat_map(|a| [json!(format!("{a}:read")), json!(format!("{a}:write"))]).collect())
        .unwrap_or_default();
    let body = json!({
        "issuer": origin,
        "authorization_endpoint": format!("{origin}/oauth/authorize"),
        "token_endpoint": format!("{origin}/api/oauth/token"),
        "registration_endpoint": format!("{origin}/api/oauth/register"),
        "revocation_endpoint": format!("{origin}/api/oauth/revoke"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
        "scopes_supported": scopes,
    });
    respond(200, Some(body.to_string()), &[])
}

/// `GET /.well-known/oauth-protected-resource/api/mcp/{store}` (RFC 9728,
/// `protectedResourceMetadata`): which authorization server signs clients in for this address.
/// A store segment that is not plain (letters, digits, `-._~`) hands back: Next's own decoding
/// of it is not copied here.
pub async fn protected_resource(method: Method, slug: Result<Path<String>, axum::extract::rejection::PathRejection>) -> Response {
    if !enabled(GROUP) {
        return off(GROUP);
    }
    if method != Method::GET {
        return rpc::fallback("mcp: Next answers this method of the metadata route itself");
    }
    let Ok(Path(slug)) = slug else { return rpc::fallback("mcp: store segment does not decode") };
    if slug.is_empty() || !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b)) {
        return rpc::fallback("mcp: a store segment that is not plain");
    }
    let Some(origin) = admin_origin() else { return rpc::fallback("mcp: no ADMIN_URL on api-rs") };
    let body = json!({
        "resource": format!("{origin}/api/mcp/{slug}"),
        "authorization_servers": [origin],
        "bearer_methods_supported": ["header"],
        "resource_name": format!("{} MCP", data()["brand"].as_str().unwrap_or_default()),
    });
    respond(200, Some(body.to_string()), &[])
}

/// `mcpHost().origin`: `ADMIN_URL` without one trailing slash.
fn admin_origin() -> Option<String> {
    let origin = std::env::var("ADMIN_URL").ok().filter(|s| !s.trim().is_empty())?;
    Some(origin.strip_suffix('/').unwrap_or(&origin).to_string())
}

async fn post(st: &AppState, slug: &str, headers: &HeaderMap, body: &Bytes) -> Result<Response, Back> {
    let origin = std::env::var("ADMIN_URL").ok().filter(|s| !s.trim().is_empty()).ok_or("no ADMIN_URL on api-rs")?;
    let origin = origin.strip_suffix('/').unwrap_or(&origin).to_string();
    if !slug.bytes().all(|b| (0x21..0x7f).contains(&b) && b != b'"') {
        return Err("store segment is not plain ASCII".into());
    }
    if body.len() > BODY_MAX {
        return Err("body over 4 MiB".into());
    }
    let redis = st.redis.as_ref().ok_or("no REDIS_URL on api-rs (the rate limit is TS's)")?;
    for h in ["authorization", "x-forwarded-for", "x-real-ip"] {
        if headers.get_all(h).iter().any(|v| !v.as_bytes().iter().all(|b| b.is_ascii() && *b != 0)) {
            return Err("a header TS reads is not plain ASCII".into());
        }
    }
    let unauthorized = |error: Option<&str>| {
        let link = format!("{origin}/.well-known/oauth-protected-resource/api/mcp/{slug}");
        let mut params = vec![format!("resource_metadata=\"{link}\"")];
        if let Some(e) = error {
            params.push(format!("error=\"{e}\""));
        }
        respond(401, Some(json!({ "error": error.unwrap_or("unauthorized") }).to_string()), &[("www-authenticate", format!("Bearer {}", params.join(", ")))])
    };
    let Some(token) = v1::bearer(super::header(headers, "authorization").as_deref()) else {
        return Ok(unauthorized(None));
    };
    let now = v1::now_ms();
    let principal = match v1::authenticate(st, &token, v1::client_ip(headers).as_deref(), now).await? {
        Some(p) if p.store_slug == slug.to_lowercase() => p,
        _ => return Ok(unauthorized(Some("invalid_token"))),
    };
    let key = format!("ratelimit:api:{}", principal.grant_id);
    let hit = v1::rate_hit(redis, &key, now.timestamp_millis()).await?;
    if !hit.ok {
        let body = fail(Value::Null, -32000, "Too many requests for this client. Slow down.").to_string();
        return Ok(respond(429, Some(body), &[("retry-after", hit.retry_after_s.to_string())]));
    }
    let started = std::time::Instant::now();
    let out = answer_all(st, &principal, body).await;
    let tag = match &out {
        Ok(r) => r.status().as_u16().to_string(),
        Err(r) => format!("fallback ({r})"),
    };
    println!("mcp {slug} {tag} {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    if out.is_err() {
        v1::unhit(redis, &key, &hit.member).await;
    }
    out
}

/// The JSON-RPC id as JS would write it back.
fn rpc_id(v: &Value) -> Result<Value, Back> {
    match v {
        Value::Number(n) => {
            const SAFE: f64 = 9_007_199_254_740_992.0;
            if let Some(i) = n.as_i64() {
                if (i as f64).abs() <= SAFE {
                    return Ok(json!(i));
                }
            } else if n.as_u64().is_none() {
                let f = n.as_f64().unwrap_or(f64::NAN);
                if f.is_finite() && f.fract() == 0.0 && f.abs() <= SAFE {
                    return Ok(json!(f as i64));
                }
            }
            Err("a JSON-RPC id number JS would write differently".into())
        }
        other => Ok(other.clone()),
    }
}

async fn answer_all(st: &AppState, p: &Principal, body: &Bytes) -> Result<Response, Back> {
    // `request.json()`: UTF-8 with a leading BOM dropped. Anything serde cannot read exactly as
    // JSON.parse would hands back (TS answers its own Parse error).
    let text = std::str::from_utf8(body).map_err(|_| "body is not UTF-8")?;
    // Whether `request.json()` drops a leading BOM differs between runtimes: TS decides.
    if text.starts_with('\u{feff}') {
        return Err("body starts with a BOM".into());
    }
    let parsed: Value = serde_json::from_str(text).map_err(|_| "body does not parse here")?;
    let batch = parsed.is_array();
    let messages: Vec<Value> = match parsed {
        Value::Array(a) => a,
        other => vec![other],
    };
    if messages.is_empty() || messages.len() > 20 {
        return Ok(respond(400, Some(fail(Value::Null, -32600, "Invalid request").to_string()), &[]));
    }
    // Each tools/call commits its own rows in TS: a batch holding one could not hand back cleanly.
    if messages.len() > 1 && messages.iter().any(|m| m.get("method").and_then(Value::as_str) == Some("tools/call")) {
        return Err("a batch with tools/call".into());
    }
    let mut answers = Vec::new();
    for raw in &messages {
        let Some(m) = valid_message(raw)? else {
            answers.push(fail(Value::Null, -32600, "Invalid request"));
            continue;
        };
        if let Some(reply) = answer(st, p, m).await? {
            answers.push(reply);
        }
    }
    if answers.is_empty() {
        return Ok(respond(202, None, &[]));
    }
    let out = if batch { Value::Array(answers) } else { answers.swap_remove(0) };
    Ok(respond(200, Some(out.to_string()), &[]))
}

struct Message<'a> {
    /// None: a notification.
    id: Option<Value>,
    method: &'a str,
    params: Option<&'a Value>,
}

/// `RpcRequestSchema.safeParse(raw)`: None when it fails.
fn valid_message(raw: &Value) -> Result<Option<Message<'_>>, Back> {
    let Value::Object(o) = raw else { return Ok(None) };
    if o.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Ok(None);
    }
    let id = match o.get("id") {
        None => None,
        Some(v @ (Value::String(_) | Value::Number(_) | Value::Null)) => Some(rpc_id(v)?),
        Some(_) => return Ok(None),
    };
    let Some(method) = o.get("method").and_then(Value::as_str) else { return Ok(None) };
    if utf16_len(method) > 100 {
        return Ok(None);
    }
    Ok(Some(Message { id, method, params: o.get("params") }))
}

/// One store transaction with `app.store_id` set (TS's `withStore`).
async fn store_tx<'c>(client: &'c mut deadpool_postgres::Client, store_id: &uuid::Uuid) -> Result<deadpool_postgres::Transaction<'c>, Back> {
    let tx = client.transaction().await.map_err(|e| format!("db: {e}"))?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id.to_string()]).await.map_err(|e| format!("db: {e}"))?;
    Ok(tx)
}

/// `envFor`: the MCP settings and the store's facts.
struct Env {
    allow_changes: bool,
    read_customers: bool,
    store: (String, String, String, String),
}

async fn env_for(st: &AppState, p: &Principal) -> Result<Env, Back> {
    let mut client = st.pool.get().await.map_err(|e| format!("pool: {e}"))?;
    let tx = store_tx(&mut client, &p.store_id).await?;
    let row = tx
        .query_opt("select preferences, name, slug, currency, timezone from store where id = $1", &[&p.store_id])
        .await
        .map_err(|e| format!("db: {e}"))?;
    tx.commit().await.map_err(|e| format!("db: {e}"))?;
    let (prefs, store) = match row {
        Some(r) => (r.get::<_, Option<Value>>(0), (r.get(1), r.get(2), r.get(3), r.get(4))),
        None => (None, ("your store".into(), String::new(), "INR".into(), "Asia/Kolkata".into())),
    };
    // `parseMcpSettings`: `.catch` per field, the whole default when `mcp` is not an object.
    let mcp = prefs.as_ref().and_then(|p| p.as_object()).and_then(|o| o.get("mcp")).filter(|v| !v.is_null());
    let (allow_changes, read_customers) = match mcp {
        None => (true, false),
        Some(Value::Object(m)) => (m.get("allowChanges").and_then(Value::as_bool).unwrap_or(true), m.get("readCustomers").and_then(Value::as_bool).unwrap_or(false)),
        Some(_) => (true, false),
    };
    Ok(Env { allow_changes, read_customers, store })
}

fn can(p: &Principal, permission: &str) -> bool {
    p.permissions.iter().any(|x| x == permission)
}

async fn answer(st: &AppState, p: &Principal, m: Message<'_>) -> Result<Option<Value>, Back> {
    let Some(id) = m.id else { return Ok(None) };
    let d = data();
    Ok(Some(match m.method {
        "initialize" => {
            let env = env_for(st, p).await?;
            let asked = m.params.and_then(|x| x.as_object()).and_then(|o| o.get("protocolVersion")).and_then(Value::as_str);
            let versions = d["protocolVersions"].as_array().ok_or("mcp.json")?;
            let version = versions.iter().find(|v| v.as_str() == asked && asked.is_some()).unwrap_or(&versions[0]).clone();
            let brand = d["brand"].as_str().unwrap_or_default();
            let instructions = d["instructions"].as_str().unwrap_or_default().replace("\u{0}S", &env.store.0);
            ok(
                id,
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": brand.to_lowercase(), "title": brand, "version": "1.0.0" },
                    "instructions": instructions,
                }),
            )
        }
        "ping" => ok(id, json!({})),
        "tools/list" => {
            let env = env_for(st, p).await?;
            ok(id, json!({ "tools": list_tools(p, &env) }))
        }
        "tools/call" => {
            let params = m.params.and_then(|x| x.as_object());
            let name = params.and_then(|o| o.get("name")).and_then(Value::as_str).filter(|n| utf16_len(n) <= 100);
            let Some(name) = name else { return Ok(Some(fail(id, -32602, "tools/call needs a tool name"))) };
            let args = params.and_then(|o| o.get("arguments"));
            let env = env_for(st, p).await?;
            let r = call_tool(st, p, &env, name, args).await?;
            let mut result = Map::new();
            result.insert("content".into(), json!([{ "type": "text", "text": r.text }]));
            if matches!(r.data, Value::Object(_) | Value::Array(_)) {
                result.insert("structuredContent".into(), r.data);
            }
            result.insert("isError".into(), Value::Bool(r.is_error));
            ok(id, Value::Object(result))
        }
        "resources/list" => ok(id, json!({ "resources": [] })),
        "prompts/list" => ok(id, json!({ "prompts": [] })),
        other => fail(id, -32601, &format!("Unknown method {other}")),
    }))
}

/// `listMcpTools`, each as `tools/list` writes it.
fn list_tools(p: &Principal, env: &Env) -> Vec<Value> {
    let d = data();
    let tool = |t: &Value, read_only: bool| {
        let name = t["name"].as_str().unwrap_or_default();
        json!({
            "name": name,
            "description": t["description"],
            "inputSchema": t["inputSchema"],
            "annotations": { "readOnlyHint": read_only, "destructiveHint": name == "runAction" },
        })
    };
    let mut out = Vec::new();
    for t in d["reads"].as_array().into_iter().flatten() {
        if can(p, t["permission"].as_str().unwrap_or_default()) {
            out.push(tool(t, true));
        }
    }
    if can(p, "customers.read") {
        out.push(tool(&d["customerDetails"], true));
    }
    if env.allow_changes {
        for t in d["actions"].as_array().into_iter().flatten() {
            if can(p, t["permission"].as_str().unwrap_or_default()) {
                out.push(tool(t, false));
            }
        }
    }
    let admin = &d["adminTools"][if env.allow_changes { "on" } else { "off" }];
    for t in admin.as_array().into_iter().flatten() {
        out.push(tool(t, t["name"] != "runAction"));
    }
    out
}

/// `McpCallResult`.
struct CallResult {
    text: String,
    data: Value,
    is_error: bool,
}

fn refused(text: impl Into<String>) -> CallResult {
    CallResult { text: text.into(), data: Value::Null, is_error: true }
}

/// The read tools this grant may call (`readToolsFor`), by name.
fn read_allowed(p: &Principal, name: &str) -> bool {
    if name == "customerDetails" {
        return can(p, "customers.read");
    }
    data()["reads"].as_array().into_iter().flatten().any(|t| t["name"] == name && can(p, t["permission"].as_str().unwrap_or_default()))
}

async fn call_tool(st: &AppState, p: &Principal, env: &Env, name: &str, args: Option<&Value>) -> Result<CallResult, Back> {
    match name {
        "searchActions" | "describeAction" | "runAction" => return admin_tool(st, p, env, name, args).await,
        _ => {}
    }
    if proto_key(name) {
        return Err("tool name is an Object.prototype key".into());
    }
    if name == "customerDetails" && !env.read_customers {
        let summary = format!("{} tried to read customer details → blocked", p.name);
        return blocked(st, p, name, &summary, CUSTOMERS_OFF).await;
    }
    if read_allowed(p, name) {
        if name == "customerDetails" {
            return Err("customerDetails reads customers on TS".into());
        }
        return read_tool(st, p, env, name, args).await;
    }
    let action = data()["actions"].as_array().into_iter().flatten().find(|a| a["name"] == name);
    let Some(action) = action.filter(|a| can(p, a["permission"].as_str().unwrap_or_default())) else {
        return Ok(refused(format!("There is no tool called {name} for this connection.")));
    };
    let _ = action;
    if !env.allow_changes {
        let summary = format!("{} tried to make a change → blocked", p.name);
        return blocked(st, p, name, &summary, CHANGES_OFF).await;
    }
    Err(format!("{name}: proposals and approvals run on TS"))
}

// ---- activity rows -----------------------------------------------------------------------------

/// `recordApiActivity` (`summary.slice(0, 300)`, `detail.slice(0, 500)`), id from `NEW_ID_SQL`.
async fn record(tx: &deadpool_postgres::Transaction<'_>, p: &Principal, kind: &str, tool: &str, summary: &str, detail: &str) -> Result<(), Back> {
    let summary = v1::js_slice(summary, 300).ok_or("summary cut inside a character pair")?;
    let detail = v1::js_slice(detail, 500).ok_or("detail cut inside a character pair")?;
    let at = v1::now_ms();
    // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
    let sql = format!(
        "insert into api_activity (id, store_id, grant_id, kind, tool, summary, detail, ai_action_id, created_at) values ({}, $1, $2, $3, $4, $5, $6, null, $7)",
        crate::procs::writes::NEW_ID_SQL
    );
    tx.execute(&sql, &[&p.store_id, &p.grant_id, &kind, &tool, &summary, &detail, &at]).await.map_err(|e| format!("log: {e}"))?;
    Ok(())
}

/// `recordApiRead`: one row per grant and tool per ten minutes.
async fn record_read(tx: &deadpool_postgres::Transaction<'_>, p: &Principal, tool: &str, summary: &str, detail: &str) -> Result<(), Back> {
    let since = v1::now_ms() - chrono::Duration::milliseconds(10 * 60_000);
    let recent = tx
        .query_opt("select id from api_activity where kind = 'read' and grant_id = $1 and tool = $2 and created_at >= $3 limit 1", &[&p.grant_id, &tool, &since])
        .await
        .map_err(|e| format!("log: {e}"))?;
    if recent.is_some() {
        return Ok(());
    }
    record(tx, p, "read", tool, summary, detail).await
}

/// A row in its own store transaction (TS's `withStore(…, recordApi…)`).
async fn log_row(st: &AppState, p: &Principal, kind: &str, tool: &str, summary: &str, detail: &str) -> Result<(), Back> {
    let mut client = st.pool.get().await.map_err(|e| format!("pool: {e}"))?;
    let tx = store_tx(&mut client, &p.store_id).await?;
    if kind == "read" {
        record_read(&tx, p, tool, summary, detail).await?;
    } else {
        record(&tx, p, kind, tool, summary, detail).await?;
    }
    tx.commit().await.map_err(|e| format!("db: {e}"))
}

/// `blocked()` in tools.ts.
async fn blocked(st: &AppState, p: &Principal, tool: &str, summary: &str, detail: &str) -> Result<CallResult, Back> {
    log_row(st, p, "blocked", tool, summary, detail).await?;
    Ok(refused(detail))
}

// ---- read tools ----------------------------------------------------------------------------------

/// A JS template's `${x}` of a fact's label or value; None for anything but a string or number.
fn js_text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) if n.as_i64().is_some() => Some(n.to_string()),
        _ => None,
    }
}

async fn read_tool(st: &AppState, p: &Principal, env: &Env, name: &str, args: Option<&Value>) -> Result<CallResult, Back> {
    if env.store.2 != "INR" || env.store.3 != "Asia/Kolkata" {
        return Err("read tools: only INR stores on India time are ported".into());
    }
    let empty = json!({});
    let raw = match args {
        None | Some(Value::Null) => &empty,
        Some(v) => v,
    };
    let input = crate::procs::askai::mcp_parse_read(name, raw)?.ok_or("read tool input refused by zod (TS words the issues)")?;
    let session = session_of(p);
    let mut client = st.pool.get().await.map_err(|e| format!("pool: {e}"))?;
    let member = crate::scope::membership(&client, &session).await.map_err(|o| format!("membership: {o:?}"))?;
    if member.store_id != p.store_id {
        return Err("the member's organization is another store".into());
    }
    let tx = store_tx(&mut client, &p.store_id).await?;
    let mut scope = crate::scope::scope_for(&tx, member, &[]).await.map_err(|o| format!("scope: {o:?}"))?;
    scope.token = Some(p.permissions.clone());
    let headers = HeaderMap::new();
    let ctx = crate::Ctx { tx: &tx, scope: &scope, session: &session, headers: &headers, keys: &st.keys, redis: st.redis.as_ref() };
    let out = crate::procs::askai::mcp_run_read(name, &ctx, env.store.clone(), p.user_id.clone(), p.email.clone(), can(p, "customers.read"), &input)
        .await
        .ok_or_else(|| format!("{name} is not a ported read tool"))?
        .map_err(|o| format!("{name}: {o:?}"))?;
    let labels = &data()["readLabels"];
    let summary = match labels.get(name).and_then(Value::as_str) {
        Some(l) => format!("{} {l}", p.name),
        None => format!("{} used {name}", p.name),
    };
    record_read(&tx, p, name, &summary, &format!("{} · read only", p.user_name)).await?;
    drop(ctx);
    tx.commit().await.map_err(|e| format!("db: {e}"))?;
    let text = match out.get("facts").and_then(Value::as_array) {
        Some(facts) => {
            let mut lines = Vec::new();
            for f in facts {
                let (Some(l), Some(v)) = (js_text(&f["label"]), js_text(&f["value"])) else {
                    return Err("a fact TS would write differently".into());
                };
                lines.push(format!("{l}: {v}"));
            }
            lines.join("\n")
        }
        None => out.to_string(),
    };
    Ok(CallResult { text, data: out, is_error: false })
}

fn session_of(p: &Principal) -> Session {
    Session {
        user_id: p.user_id.clone(),
        email: p.email.clone(),
        name: p.user_name.clone(),
        active_organization_id: Some(p.organization_id.clone()),
        session_id: format!("api:{}", p.grant_id),
    }
}

// ---- searchActions / describeAction / runAction ----------------------------------------------------

/// `text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)`.
fn words(text: &str) -> Vec<String> {
    text.to_lowercase().split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit())).filter(|w| !w.is_empty()).map(str::to_string).collect()
}

/// JS `String.prototype.trim`'s whitespace.
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// The catalogue row for a procedure path (`mcp.json`), if MCP lists it.
pub(super) fn entry(path: &str) -> Option<&'static Value> {
    static BY: std::sync::OnceLock<std::collections::HashMap<String, usize>> = std::sync::OnceLock::new();
    let cat = data()["catalogue"].as_array()?;
    let by = BY.get_or_init(|| cat.iter().enumerate().map(|(i, e)| (e["path"].as_str().unwrap_or_default().to_string(), i)).collect());
    by.get(path).map(|i| &cat[*i])
}

/// `env.principal.scopes[area]` (only an object has areas).
fn access<'a>(p: &'a Principal, area: &str) -> Option<&'a Value> {
    match &p.scopes {
        Value::Object(m) => m.get(area).filter(|v| v1::truthy(v)),
        _ => None,
    }
}

/// `outsideGrant`.
fn outside_grant(p: &Principal, area: &str, kind: &str) -> Option<String> {
    let shown = area.replacen('_', " ", 1);
    let Some(a) = access(p, area) else { return Some(format!("This connection was not given access to {shown}.")) };
    if kind != "read" && a.as_str() != Some("write") {
        return Some(format!("This connection can only read {shown}."));
    }
    None
}

/// `approvalOf`.
fn approval_of(env: &Env, kind: &str) -> &'static str {
    if kind == "read" {
        "no"
    } else if !env.allow_changes {
        "blocked"
    } else if kind == "sensitive" {
        "always"
    } else {
        "no"
    }
}

/// The object a tool's zod input reads (`args ?? {}`); None when zod would refuse a non-object.
fn args_object(args: Option<&Value>) -> Option<Map<String, Value>> {
    match args {
        None | Some(Value::Null) => Some(Map::new()),
        Some(Value::Object(m)) => Some(m.clone()),
        Some(_) => None,
    }
}

const ZOD: &str = "tool input refused by zod (TS words the issues)";

async fn admin_tool(st: &AppState, p: &Principal, env: &Env, name: &str, args: Option<&Value>) -> Result<CallResult, Back> {
    let a = args_object(args).ok_or(ZOD)?;
    if name == "runAction" {
        return run_action(st, p, env, &a).await;
    }
    let result = if name == "searchActions" { search(p, &a)? } else { describe(p, env, &a)? };
    let summary = format!("{} {}", p.name, if name == "searchActions" { "searched admin actions" } else { "read how an admin action works" });
    log_row(st, p, "read", name, &summary, &format!("{} · read only", p.user_name)).await?;
    Ok(result)
}

fn search(p: &Principal, a: &Map<String, Value>) -> Result<CallResult, Back> {
    let query = match a.get("query") {
        None => String::new(),
        Some(Value::String(s)) => s.trim_matches(js_space).to_string(),
        Some(_) => return Err(ZOD.into()),
    };
    if utf16_len(&query) > 200 {
        return Err(ZOD.into());
    }
    let areas = data()["apiAreas"].as_array().ok_or("mcp.json")?;
    let area = match a.get("area") {
        None => None,
        Some(v @ Value::String(_)) if areas.contains(v) => v.as_str(),
        Some(_) => return Err(ZOD.into()),
    };
    let terms = words(&query);
    let mut scored: Vec<(i64, i64, &Value)> = Vec::new();
    for e in data()["catalogue"].as_array().into_iter().flatten() {
        let ea = e["area"].as_str().unwrap_or_default();
        if access(p, ea).is_none() || area.is_some_and(|x| x != ea) {
            continue;
        }
        let name = e["words"].as_str().unwrap_or_default();
        let about = e["about"].as_str().unwrap_or_default();
        let score: i64 = terms.iter().map(|t| if name.contains(t.as_str()) { 3 } else { 0 } + if about.contains(t.as_str()) { 1 } else { 0 }).sum();
        if !terms.is_empty() && score <= 0 {
            continue;
        }
        scored.push((score, e["rank"].as_i64().unwrap_or(0), e));
    }
    scored.sort_by(|x, y| y.0.cmp(&x.0).then(x.1.cmp(&y.1)));
    let actions: Vec<Value> = scored
        .iter()
        .take(SEARCH_LIMIT)
        .map(|(_, _, e)| json!({ "path": e["path"], "description": e["description"], "kind": e["kind"], "area": e["area"] }))
        .collect();
    let text = if actions.is_empty() {
        "No matching actions in the areas this connection can reach. Try other words.".to_string()
    } else {
        actions
            .iter()
            .map(|x| format!("{} ({}, {}): {}", x["path"].as_str().unwrap_or_default(), x["kind"].as_str().unwrap_or_default(), x["area"].as_str().unwrap_or_default(), x["description"].as_str().unwrap_or_default()))
            .collect::<Vec<_>>()
            .join("\n")
    };
    Ok(CallResult { text, data: json!({ "actions": actions }), is_error: false })
}

/// `DescribeInput` / `RunInput`'s `path`: a string of at most 120 UTF-16 units.
fn path_of(a: &Map<String, Value>) -> Result<String, Back> {
    match a.get("path") {
        Some(Value::String(s)) if utf16_len(s) <= 120 => Ok(s.clone()),
        _ => Err(ZOD.into()),
    }
}

fn describe(p: &Principal, env: &Env, a: &Map<String, Value>) -> Result<CallResult, Back> {
    let path = path_of(a)?;
    let Some(e) = entry(&path) else {
        return Ok(refused(format!("There is no action called {path}. Use searchActions to find one.")));
    };
    let brand = data()["brand"].as_str().unwrap_or_default();
    let kind = e["kind"].as_str().unwrap_or_default();
    let area = e["area"].as_str().unwrap_or_default();
    let approval = approval_of(env, kind);
    let out = json!({
        "path": e["path"],
        "name": e["name"],
        "description": e["description"],
        "kind": kind,
        "area": area,
        "sensitive": e["sensitive"],
        "needsApproval": approval,
        "reachable": outside_grant(p, area, kind).unwrap_or_else(|| "yes".into()),
        "inputSchema": e["inputSchema"],
        "output": "JSON. A file (label, invoice, export) comes back as a download link valid for 10 minutes.",
    });
    let waits = match approval {
        "no" => "Runs at once.".to_string(),
        "always" => format!("Sensitive: always waits for approval in {brand}."),
        _ => "Changes are off for this store, so this will be refused.".to_string(),
    };
    let text = format!("{}: {} {waits}", e["name"].as_str().unwrap_or_default(), e["description"].as_str().unwrap_or_default());
    Ok(CallResult { text, data: out, is_error: false })
}

/// `exclusionReason(path)` for a path that is not in the catalogue.
fn exclusion_reason(path: &str) -> Result<Option<String>, Back> {
    let d = data();
    let ns = path.split('.').next().unwrap_or("");
    if proto_key(ns) || proto_key(path) {
        return Err("action path is an Object.prototype key".into());
    }
    if let Some(r) = d["excludedNamespaces"].get(ns).and_then(Value::as_str) {
        return Ok(Some(r.to_string()));
    }
    if let Some(r) = d["excludedPaths"].get(path).and_then(Value::as_str) {
        return Ok(Some(r.to_string()));
    }
    let has_area = d["pathArea"].get(path).is_some() || d["namespaceArea"].get(ns).is_some();
    Ok((!has_area).then(|| "no MCP & API area covers it yet".to_string()))
}

/// `JSON.stringify(v).length`; None where Rust could not count it like JS.
fn js_json_len(v: &Value) -> Option<usize> {
    Some(match v {
        Value::Null => 4,
        Value::Bool(b) => if *b { 4 } else { 5 },
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                if i.unsigned_abs() > 9_007_199_254_740_992 {
                    return None;
                }
                i.to_string().len()
            } else if n.as_u64().is_some() {
                return None;
            } else {
                let f = n.as_f64()?;
                if f.fract() == 0.0 && f.abs() < 9e15 {
                    (f as i64).to_string().len()
                } else if (1e-6..1e21).contains(&f.abs()) {
                    format!("{f}").len()
                } else {
                    return None;
                }
            }
        }
        Value::String(s) => utf16_len(&serde_json::to_string(s).ok()?),
        Value::Array(a) => {
            let mut n = 2 + a.len().saturating_sub(1);
            for x in a {
                n += js_json_len(x)?;
            }
            n
        }
        Value::Object(o) => {
            let mut n = 2 + o.len().saturating_sub(1);
            for (k, x) in o {
                n += utf16_len(&serde_json::to_string(k).ok()?) + 1 + js_json_len(x)?;
            }
            n
        }
    })
}

async fn run_action(st: &AppState, p: &Principal, env: &Env, a: &Map<String, Value>) -> Result<CallResult, Back> {
    let path = path_of(a)?;
    let input = a.get("input");
    let Some(e) = entry(&path) else {
        let why = exclusion_reason(&path)?.unwrap_or_else(|| "no such action".into());
        let summary = format!("{} tried {path} → not available", p.name);
        let detail = format!("{} · not available to MCP clients: {why}", p.user_name);
        log_row(st, p, "blocked", &path, &summary, &detail).await?;
        return Ok(refused(format!("There is no action called {path}. Use searchActions to find one.")));
    };
    let size = js_json_len(input.unwrap_or(&Value::Null)).ok_or("input length counted differently in JS")?;
    if size > MAX_INPUT_CHARS {
        return Ok(refused(format!("The input is too large ({size} characters, at most {MAX_INPUT_CHARS}).")));
    }
    let kind = e["kind"].as_str().unwrap_or_default();
    let area = e["area"].as_str().unwrap_or_default();
    // `kindForInput` can only turn a write sensitive: the refusals below read the same for both.
    let refusal = outside_grant(p, area, kind).or_else(|| (approval_of(env, kind) == "blocked").then(|| CHANGES_OFF.to_string()));
    if let Some(r) = refusal {
        let summary = format!("{} tried {path} → blocked", p.name);
        log_row(st, p, "blocked", &path, &summary, &format!("{} · {r}", p.user_name)).await?;
        return Ok(refused(r));
    }
    if kind == "sensitive" {
        return Err(format!("runAction {path}: sensitive, it waits in AI approvals (queued on TS)"));
    }
    if kind == "write" && SENSITIVE_WHEN.contains(&path.as_str()) {
        return Err(format!("runAction {path}: sensitive for some inputs (kindForInput is TS's)"));
    }
    // TS parses the input with the procedure's schema before the procedure (and its permission
    // check) runs. Rust's procedures read no input and null alike and check permissions first, so
    // only inputs whose zod outcome is known here go on: none or `{}` when zod takes it (from
    // mcp_gen), anything else only while the procedure succeeds (a refusal hands back below).
    let known_ok = match input {
        None => e["acceptsUndefined"] == true,
        Some(Value::Object(m)) if m.is_empty() => e["acceptsEmpty"] == true,
        Some(Value::Null) => return Err("runAction with input null".into()),
        Some(_) => false,
    };
    if input.is_none() && e["acceptsUndefined"] != true {
        return Err("runAction: zod refuses no input (TS words it)".into());
    }
    if matches!(input, Some(Value::Object(m)) if m.is_empty()) && e["acceptsEmpty"] != true {
        return Err("runAction: zod refuses {} (TS words it)".into());
    }
    if kind == "write" {
        if !v1::api_writes_on_for(area) {
            return Err(format!("runAction {path}: changes run on TS (RS_ADMIN_API_WRITES off, or {area} not in RS_ADMIN_API_WRITES_AREAS)"));
        }
        return run_write(st, p, &path, input, known_ok).await;
    }
    if super::v1_list::V1_READS.binary_search(&path.as_str()).is_err() {
        return Err(format!("runAction {path}: not a read /api/v1 answers"));
    }
    // A read api-rs files as a write (it calls a courier, or TS once logged it) runs the same:
    // `record_change` skips every `V1_READS` path, and `v1::run` asks for no approval for one.
    let Some(spec) = crate::procs::spec(&path) else { return Err(format!("runAction {path}: not ported")) };
    if spec.write && !v1::api_writes_on_for(area) {
        return Err(format!("runAction {path}: api-rs files it as a write (RS_ADMIN_API_WRITES off, or {area} not in RS_ADMIN_API_WRITES_AREAS)"));
    }
    // Shaped before the commit: a read that writes (a courier's label) hands back with nothing kept.
    run_now(st, p, &path, spec, input, known_ok, shape).await
}

/// `runNow` for a change (`kind` write, "Allow AI clients to make changes" on): the procedure as
/// the token's member, exactly like `/api/v1`'s writes (`v1::run`: the role capped by the grant,
/// `recordChange` with source `mcp`/`api`, the token's `change` row), with no request headers
/// (TS's `new Headers()`). A role that ticks "Needs approval" hands back before anything (TS
/// may queue it). The answer is shaped before the commit: one api-rs cannot write like TS rolls
/// the call back and hands it over, so nothing is written twice. A refusal is TS's `blocked` row
/// and the procedure's message, but only when TS's zod parse is known to pass (`known_ok`);
/// otherwise, and for a failure TS would throw (5xx), the call rolls back and hands back.
async fn run_write(st: &AppState, p: &Principal, path: &str, input: Option<&Value>, known_ok: bool) -> Result<CallResult, Back> {
    let Some(spec) = crate::procs::spec(path) else { return Err(format!("runAction {path}: not ported")) };
    if !spec.write {
        return Err(format!("runAction {path}: api-rs has it as a read (TS logs it as a change)"));
    }
    run_now(st, p, path, spec, input, known_ok, shape_write).await
}

/// `runNow` for a read or a change, as the token's member (`v1::run_checked_sent`): the answer is
/// shaped by `shaper` before the commit, and a refusal TS may word differently rolls back; both
/// hand the call to TS with nothing written. Once the procedure sent a request that may change
/// something outside (`procs::sent_out`), nothing hands back any more: see [`answer_sent`].
async fn run_now(
    st: &AppState,
    p: &Principal,
    path: &str,
    spec: crate::procs::Spec,
    input: Option<&Value>,
    known_ok: bool,
    shaper: fn(&V) -> Result<CallResult, Back>,
) -> Result<CallResult, Back> {
    let ok = |v: &V| shaper(v).err();
    let err = |e: &rpc::RpcError| refusal_back(e, known_ok);
    let check = v1::Check { ok: &ok, err: &err };
    let (out, sent) = v1::run_checked_sent(st, path, spec, p, &HeaderMap::new(), input.cloned().unwrap_or(Value::Null), Some(check)).await;
    if sent {
        return Ok(answer_sent(st, p, path, out).await);
    }
    match out {
        Out::Ok(v) => shaper(&v),
        Out::Err(e) => {
            if let Some(why) = refusal_back(&e, known_ok) {
                return Err(format!("runAction {path}: {why}"));
            }
            let summary = format!("{} tried {path} → refused", p.name);
            log_row(st, p, "blocked", path, &summary, &format!("{} · {}", p.user_name, e.message)).await?;
            Ok(refused(e.message))
        }
        Out::Fallback(why) => Err(format!("runAction {path}: {why}")),
    }
}

/// The change was made (its answer could not be shaped like TS's `JSON.stringify`).
const SENT_DONE: &str = "Done. The change was made, but its answer cannot be shown here; check it in the admin.";
/// The procedure sent a request outside, then could not finish in api-rs (its rows rolled back):
/// the same words `/api/rpc` and `/api/v1` answer with (`procs::sent_out::settle`).
const SENT_UNFINISHED: &str = crate::procs::sent_out::UNFINISHED;

/// The answer for a call that already sent a request that may change something outside (a
/// courier booking, a message, a gateway call): it is never handed back, since TS's replay would
/// send it a second time (a second parcel, a second email). Worded like TS's `runNow` where Rust
/// can: an answer shaped as a change's, a refusal's message, "The action failed." for a 5xx, each
/// refusal with its `blocked` row (a row that cannot be written is only reported).
async fn answer_sent(st: &AppState, p: &Principal, path: &str, out: Out) -> CallResult {
    let message = match out {
        Out::Ok(v) => return sent_ok(&v),
        Out::Err(e) if e.status < 500 => e.message,
        Out::Err(_) => "The action failed.".to_string(),
        Out::Fallback(why) => {
            eprintln!("[mcp] runAction {path}: sent outside, then {why}; answered, not handed back");
            crate::gaps::record(path, &format!("sent outside, then: {why} (MCP answered, not replayed)"));
            SENT_UNFINISHED.to_string()
        }
    };
    let summary = format!("{} tried {path} → refused", p.name);
    if let Err(e) = log_row(st, p, "blocked", path, &summary, &format!("{} · {message}", p.user_name)).await {
        eprintln!("[mcp] runAction {path}: blocked row not written ({e})");
    }
    refused(message)
}

/// A successful answer after a request went outside: shaped as a change's, else [`SENT_DONE`].
fn sent_ok(v: &V) -> CallResult {
    shape_write(v).unwrap_or_else(|_| CallResult { text: SENT_DONE.into(), data: Value::Null, is_error: false })
}

/// Why a write's refusal is TS's to answer, or None when TS answers it with the same message.
fn refusal_back(e: &rpc::RpcError, known_ok: bool) -> Option<String> {
    if e.status >= 500 {
        return Some(format!("{} (TS logs \"The action failed.\" and throws)", e.code));
    }
    if e.message == "Input validation failed" || !known_ok {
        return Some("refused where TS may first refuse the input".into());
    }
    None
}

/// `shape()` for a change: a file answer is "Done. It produced the file …" (a download link is
/// only made for reads), the rest like a read's answer.
fn shape_write(v: &V) -> Result<CallResult, Back> {
    if let V::File(f) = v {
        let file = json!({ "name": f.name, "type": f.mime, "size": f.bytes.len(), "url": Value::Null });
        let brand = data()["brand"].as_str().unwrap_or_default();
        return Ok(CallResult {
            text: format!("Done. It produced the file {}; open it from the {brand} admin.", f.name),
            data: json!({ "file": file }),
            is_error: false,
        });
    }
    shape(v)
}

fn has_file_or_undefined(v: &V, top: bool) -> bool {
    match v {
        V::File(_) => true,
        V::S(s) => !top && s == rpc::UNDEFINED,
        V::A(a) => a.iter().any(|x| has_file_or_undefined(x, false)),
        V::O(o) => o.iter().any(|(_, x)| has_file_or_undefined(x, false)),
        V::J(j) => j.to_string().contains("api-rs:undefined"),
        _ => false,
    }
}

/// `shape()`: the procedure's answer as text, cut at the limit.
fn shape(v: &V) -> Result<CallResult, Back> {
    // A file becomes a signed download link in TS (and the read row is already TS's: it folds).
    if has_file_or_undefined(v, true) {
        return Err("runAction answer holds a file or undefined".into());
    }
    if matches!(v, V::S(s) if s == rpc::UNDEFINED) {
        return Ok(CallResult { text: "Done.".into(), data: Value::Null, is_error: false });
    }
    let mut meta = Vec::new();
    let out = rpc::encode(v, &mut Vec::new(), &mut meta);
    // Only dates stringify the same through oRPC's JSON and `JSON.stringify`.
    if meta.iter().any(|m| m.get(0).and_then(Value::as_i64) != Some(1)) {
        return Err("runAction answer holds a value JSON.stringify writes differently".into());
    }
    let json = out.to_string();
    let len = utf16_len(&json);
    if len > MAX_RESULT_CHARS {
        let head = v1::js_slice(&json, MAX_RESULT_CHARS).ok_or("answer cut inside a character pair")?;
        let rest = len - MAX_RESULT_CHARS;
        return Ok(CallResult {
            text: format!("{head}\n… [truncated: {rest} more characters. Ask for less (filters, a smaller page) to see the rest.]"),
            data: Value::Null,
            is_error: false,
        });
    }
    let data = match &out {
        Value::Object(_) => out.clone(),
        Value::Array(_) => json!({ "items": out }),
        _ => Value::Null,
    };
    Ok(CallResult { text: json, data, is_error: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalogue_and_tables_load() {
        let d = data();
        assert!(d["catalogue"].as_array().is_some_and(|c| c.len() > 1000));
        assert_eq!(d["adminTools"]["on"].as_array().map(Vec::len), Some(3));
        assert!(entry("orders.list").is_some());
        assert!(entry("orders.nope").is_none());
        assert_eq!(exclusion_reason("zzz.x").unwrap().as_deref(), Some("no MCP & API area covers it yet"));
        assert!(exclusion_reason("constructor").is_err());
    }

    /// Every write TS's catalogue lists (MCP `kind` write, `/api/v1` `V1_WRITES`) is a write in
    /// `procs::spec` when api-rs routes it: the role's "Needs approval" tick and the grant's write
    /// access apply, and neither route hands it back as "api-rs has it as a read". The twenty
    /// listed in docs/handoff/changes/2027-01-03-rs-admin-reads-as-writes.md were reads before.
    #[test]
    fn catalogue_writes_are_spec_writes() {
        let mut reads = vec![];
        for e in data()["catalogue"].as_array().unwrap() {
            let (Some(path), Some(kind)) = (e["path"].as_str(), e["kind"].as_str()) else { continue };
            if kind == "write" && crate::procs::spec(path).is_some_and(|s| !s.write) {
                reads.push(path.to_string());
            }
        }
        for path in super::super::v1_list::V1_WRITES {
            if crate::procs::spec(path).is_some_and(|s| !s.write) {
                reads.push(format!("v1 {path}"));
            }
        }
        assert!(reads.is_empty(), "catalogue writes api-rs files as reads: {reads:?}");
        for p in ["marketing.automations.mode", "markets.suggestions", "social.captionPreview", "themes.import.editor", "themes.webPerformance", "orders.editPreview", "media.usedIn"] {
            assert!(crate::procs::spec(p).is_some_and(|s| s.write), "{p}");
        }
        // `canDetached` on TS: never held for approval, so no `required` for main.rs's check.
        for (p, perm) in [("social.captionPreview", "marketing.write"), ("inbox.aiAvailable", "inbox.read")] {
            let s = crate::procs::spec(p).unwrap();
            assert!(s.required.is_none() && s.any == [perm], "{p}");
        }
        assert_eq!(crate::procs::spec("orders.editPreview").unwrap().required, Some("orders.write"));
    }

    #[test]
    fn write_refusals_answered_only_when_ts_words_them_the_same() {
        let e = |code: &'static str, status: u16, m: &str| rpc::RpcError::new(code, status, m);
        assert_eq!(refusal_back(&e("NOT_FOUND", 404, "Order not found"), true), None);
        assert!(refusal_back(&e("NOT_FOUND", 404, "Order not found"), false).is_some());
        assert!(refusal_back(&e("BAD_REQUEST", 400, "Input validation failed"), true).is_some());
        assert!(refusal_back(&e("INTERNAL_SERVER_ERROR", 500, "Internal server error"), true).is_some());
        // The two writes kindForInput can turn sensitive are in the catalogue as writes.
        for p in SENSITIVE_WHEN {
            assert_eq!(entry(p).map(|e| e["kind"].as_str() == Some("write")), Some(true), "{p}");
        }
    }

    #[test]
    fn write_answers_shaped_like_ts() {
        let f = V::file("label.pdf", "application/pdf", vec![1, 2, 3]);
        let r = shape_write(&f).unwrap();
        let brand = data()["brand"].as_str().unwrap();
        assert_eq!(r.text, format!("Done. It produced the file label.pdf; open it from the {brand} admin."));
        assert_eq!(r.data, json!({ "file": { "name": "label.pdf", "type": "application/pdf", "size": 3, "url": null } }));
        assert!(!r.is_error);
        let done = shape_write(&rpc::undefined()).unwrap();
        assert_eq!((done.text.as_str(), done.data.clone()), ("Done.", Value::Null));
        let obj = shape_write(&rpc::V::O(vec![("id".into(), V::S("a".into()))])).unwrap();
        assert_eq!((obj.text.as_str(), obj.data.clone()), (r#"{"id":"a"}"#, json!({ "id": "a" })));
        // A file inside an object is TS's (`JSON.stringify` of a File).
        assert!(shape_write(&rpc::V::O(vec![("f".into(), f)])).is_err());
    }

    #[test]
    fn answers_after_a_request_went_out_are_never_hand_backs() {
        // After `sent_out` marked a request, an answer TS would shape differently is still
        // answered here (a hand-back would make TS book or send a second time).
        let f = V::file("label.pdf", "application/pdf", vec![1]);
        let nested = rpc::V::O(vec![("f".into(), f.clone())]);
        assert!(shape_write(&nested).is_err());
        let r = sent_ok(&nested);
        assert_eq!((r.text.as_str(), r.data.clone(), r.is_error), (SENT_DONE, Value::Null, false));
        assert!(sent_ok(&f).text.starts_with("Done. It produced the file label.pdf"));
        assert_eq!(sent_ok(&rpc::V::O(vec![("id".into(), V::S("a".into()))])).text, r#"{"id":"a"}"#);
    }

    #[test]
    fn words_and_trim_like_js() {
        assert_eq!(words("Fulfil ORDER, now!"), vec!["fulfil", "order", "now"]);
        assert_eq!(words("é-x"), vec!["x"]);
        assert_eq!(" \u{a0}a\u{feff}".trim_matches(js_space), "a");
        assert_eq!("\u{85}a".trim_matches(js_space), "\u{85}a");
    }

    #[test]
    fn json_length_like_js() {
        let v: Value = serde_json::from_str(r#"{"a":[1,2.5,true,null,"x\n😀"],"b":1.0}"#).unwrap();
        // JSON.stringify → {"a":[1,2.5,true,null,"x\n😀"],"b":1}
        assert_eq!(js_json_len(&v), Some(r#"{"a":[1,2.5,true,null,"x\n😀"],"b":1}"#.encode_utf16().count()));
        assert_eq!(js_json_len(&json!(1e-9)), None);
    }

    #[test]
    fn ids_like_js() {
        assert_eq!(rpc_id(&serde_json::from_str("1.0").unwrap()).unwrap(), json!(1));
        assert_eq!(rpc_id(&json!("a")).unwrap(), json!("a"));
        assert!(rpc_id(&serde_json::from_str("1.5").unwrap()).is_err());
        assert!(rpc_id(&serde_json::from_str("18446744073709551615").unwrap()).is_err());
    }
}
