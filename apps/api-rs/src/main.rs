//! api-rs: the Koomerce admin API (the oRPC procedures behind the admin screens and the merchant
//! phone app) in Rust, Rust plan step 4. axum + tokio-postgres (deadpool), like storefront-rs.
//!
//! It answers `POST /api/rpc/<path>` in the oRPC RPC format, for the procedures it has ported,
//! with the same JSON as `packages/api` (checked by `tools/parity.ts`). Everything else, and any
//! call it cannot answer exactly like TS, gets `501 x-api-rs: fallback`, and the caller sends it
//! to the TS route instead. Off: nothing calls it unless `API_RS_URL` is set on the admin.
//!
//! Every store procedure runs in one transaction that first does
//! `set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)` as the `app`
//! role, exactly like `withStore` with the actor, so row-level security applies.
mod gaps;
mod next_routes;
mod mail;
mod step_up;
mod step_up_list;
mod auth;
mod ba;
mod collate;
mod crypto;
mod procs;
mod redis;
mod rls;
mod rpc;
mod scope;
mod zissues;

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use rpc::Out;
use std::sync::Arc;
use std::time::Instant;
use tokio_postgres::NoTls;

pub struct AppState {
    pub pool: Pool,
    /// The admin's `AUTH_SECRET` (Better Auth cookie signatures).
    pub secret: String,
    /// `SETTINGS_SECRET` (+ previous): customer phones, blind indexes.
    pub keys: crypto::Keyring,
    /// `REDIS_URL` (Dragonfly): visitor counts for the dashboard. None: those procedures fall back.
    pub redis: Option<redis::Redis>,
    /// `DATABASE_URL_OWNER`: the platform console's connection (`platform.*`, procs/platform_rs).
    /// None: those calls fall back to TS.
    pub owner: Option<Pool>,
}

/// What a ported procedure sees: the store transaction, the guard's scope, the session and the
/// request headers (activity rows record the IP and browser).
pub struct Ctx<'a> {
    pub tx: &'a deadpool_postgres::Transaction<'a>,
    pub scope: &'a scope::Scope,
    pub session: &'a auth::Session,
    pub headers: &'a HeaderMap,
    pub keys: &'a crypto::Keyring,
    pub redis: Option<&'a redis::Redis>,
}

async fn rpc_post(
    State(st): State<Arc<AppState>>,
    Path(rest): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if cross_origin(&headers) {
        return next_routes::text(403, "Forbidden");
    }
    let input = match rpc::input_of(&body) {
        Ok(v) => v,
        Err(r) => return rpc::fallback(&r),
    };
    // Ask AI answers as an event stream (oRPC event iterator), not JSON: procs/askai.rs.
    if rest.trim_matches('/') == "ai/assistant" {
        return procs::askai::serve(st.clone(), &headers, input).await;
    }
    handle(st, rest, headers, input).await
}

/// A call that sends a file (`purchaseDocuments.upload`): oRPC posts it as multipart form data
/// (`rpc::multipart_input`); the same procedure sent as JSON is read like any other call.
async fn rpc_upload(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if cross_origin(&headers) {
        return next_routes::text(403, "Forbidden");
    }
    let ct = headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let input = if ct.to_ascii_lowercase().starts_with("multipart/form-data") {
        rpc::multipart_input(&ct, &body)
    } else {
        rpc::input_of(&body)
    };
    match input {
        Ok(v) => handle(st, "purchaseDocuments/upload".into(), headers, v).await,
        Err(r) => rpc::fallback(&r),
    }
}

/// A single GET (`GET /api/rpc/<path>?data=<json body>`). TS's `StrictGetMethodPlugin` refuses a
/// procedure not marked `method: 'GET'` with 405, and none is (`rpc::strict_get_refusal`), so a
/// GET to a procedure api-rs lists is answered here without running it. A path api-rs does not
/// list (TS may answer 404 "Not found" or 405) hands back. Inside a batch the plugin sees the
/// batch's POST, so a GET item runs like a POST: `rpc_batch` does the same.
async fn rpc_get(uri: axum::http::Uri, headers: HeaderMap) -> Response {
    if cross_origin(&headers) {
        return next_routes::text(403, "Forbidden");
    }
    match get_answer(uri.path(), uri.query()) {
        Ok(e) => rpc::error(&e),
        Err(r) => rpc::fallback(&r),
    }
}

/// `rpc_get`'s outcome: the oRPC error TS answers, or why TS has to answer.
fn get_answer(raw_path: &str, query: Option<&str>) -> Result<rpc::RpcError, String> {
    // oRPC matches `/${pathname.replace(/^\/|\/$/g, '')}` on the raw (still encoded) path and
    // decodes each segment; only plain segments read the same without decoding.
    let rest = raw_path.strip_prefix("/api/rpc/").ok_or("single GET outside /api/rpc/")?;
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let plain = !rest.is_empty() && rest.split('/').all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
    if !plain {
        return Err("single GET to a path that is not plain".into());
    }
    let path = rest.replace('/', ".");
    if procs::spec(&path).is_none() {
        return Err("single GET to a procedure api-rs does not list (TS answers 404 or 405)".into());
    }
    rpc::strict_get_refusal(query)
}

fn trim_http(v: &[u8]) -> &[u8] {
    let ws = |b: &u8| *b == b' ' || *b == b'\t';
    let start = v.iter().position(|b| !ws(b)).unwrap_or(v.len());
    let end = v.iter().rposition(|b| !ws(b)).map_or(start, |i| i + 1);
    &v[start..end]
}

/// `isCrossOriginBrowserRequest` (apps/admin/src/lib/request-site.ts): the admin's `/api/rpc`
/// route answers `403 Forbidden` before oRPC when the browser says the call came from another
/// origin (`Sec-Fetch-Site` other than `same-origin` / `none`; no header: not a browser call).
/// `Headers.get` joins a repeated header with ", ", which is never one of the two.
fn cross_origin(headers: &HeaderMap) -> bool {
    let vals: Vec<&[u8]> = headers.get_all("sec-fetch-site").iter().map(|v| v.as_bytes()).collect();
    match vals.as_slice() {
        [] => false,
        [v] => {
            // Fetch strips HTTP whitespace (tab, space; CR/LF cannot be in a value) from the ends.
            let t = trim_http(v);
            t != b"same-origin" && t != b"none"
        }
        _ => true,
    }
}

async fn handle(
    st: Arc<AppState>,
    rest: String,
    headers: HeaderMap,
    input: serde_json::Value,
) -> Response {
    let started = Instant::now();
    let path = rest.trim_matches('/').replace('/', ".");
    let out = run(&st, &path, &headers, input).await;
    let tag = match &out {
        Out::Ok(_) => "ok".to_string(),
        Out::Err(e) => e.code.to_string(),
        Out::Fallback(r) => format!("fallback ({r})"),
    };
    println!("rpc {path} {tag} {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    rpc::into_response(out)
}

/// `run_inner`, and when its handler hands back because the input is not what the schema takes,
/// oRPC's own 400 "Input validation failed" with zod's issues where `zissues` can prove them.
pub(crate) async fn run(st: &AppState, path: &str, headers: &HeaderMap, input: serde_json::Value) -> Out {
    let kept = zissues::has(path).then(|| input.clone());
    // A hand-back after a courier booking, a message or a gateway call would make TS send it again
    // (admin-spa replays every 501 fallback): it becomes a plain 500 instead (procs::sent_out).
    let out = procs::sent_out::run_settled(path, run_inner(st, path, headers, input)).await;
    match (&out, kept) {
        (Out::Fallback(r), Some(input)) if zissues::input_reason(r) => zissues::answer(path, &input).unwrap_or(out),
        _ => out,
    }
}

async fn run_inner(st: &AppState, path: &str, headers: &HeaderMap, input: serde_json::Value) -> Out {
    // Step-up (`reauth.*`, protectedProcedure): sign-in code, not store-scoped (ba::stepup).
    if path.starts_with("reauth.") {
        return ba::stepup::call(st, path, headers, input).await.unwrap_or_else(|| Out::Fallback("not ported".into()));
    }
    // `invitations.accept` (protectedProcedure): no store scope until it joins one (ba::invites).
    if path == "invitations.accept" {
        return ba::invites::call(st, path, headers, input).await.unwrap_or_else(|| Out::Fallback("not ported".into()));
    }
    // `me`, account pages, the invitation preview, the mobile app's token calls (session only).
    if ba::people::handles(path) {
        return ba::people::call(st, path, headers, input).await;
    }
    // Change email, Delete my account, and the MCP consent page (session only, no store scope).
    if ba::account_more::handles(path) {
        return ba::account_more::call(st, path, headers, input).await;
    }
    if ba::oauth_consent::handles(path) {
        return ba::oauth_consent::call(st, path, headers, input).await;
    }
    // `onboarding.start`, `slugAvailability`, `joinWaitlist` (session only, no store scope).
    if ba::onboarding::handles(path) {
        return ba::onboarding::call(st, path, headers, input).await;
    }
    // The mobile app's email-code sign-in (`base` procedures, no session).
    if ba::people_auth::handles(path) {
        return ba::people_auth::call(st, path, headers, input).await;
    }
    // `signInPage.options` (a `base` procedure): public, no session or store.
    if path == "signInPage.options" {
        return procs::kit_writes_store::sign_in_page_options();
    }
    // `platform.*` (platformProcedure): Koomerce staff only, on the owner connection.
    if procs::platform_rs::handles(path) {
        return procs::platform_rs::call(st, path, headers, input).await;
    }
    let Some(spec) = procs::spec(path) else {
        return Out::Fallback("not ported".into());
    };
    if let Some(why) = step_up::refuse(path, &input, headers.contains_key(axum::http::header::AUTHORIZATION)) {
        return Out::Fallback(why);
    }
    let step_up_check = step_up::needed(path, &input);
    let mut client = match st.pool.get().await {
        Ok(c) => c,
        Err(e) => return Out::Fallback(format!("pool: {e}")),
    };
    let now = chrono::Utc::now();
    let session = match auth::session(&client, headers, &st.secret, now).await {
        Ok(s) => s,
        Err(o) => return o,
    };
    let member = match scope::membership(&client, &session).await {
        Ok(m) => m,
        Err(o) => return o,
    };
    let actor = {
        let n = session.name.trim();
        if n.is_empty() { session.email.clone() } else { n.to_string() }
    };
    let tx = match client.transaction().await {
        Ok(t) => t,
        Err(e) => return Out::Fallback(format!("db: {e}")),
    };
    let sid = member.store_id.to_string();
    if let Err(e) = tx
        .query(
            "select set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)",
            &[&sid, &actor],
        )
        .await
    {
        return Out::Fallback(format!("db: {e}"));
    }
    let scope = match scope::scope_for(&tx, member, &spec.wanted()).await {
        Ok(s) => s,
        Err(o) => return o,
    };
    // `waitsForApproval`: a change whose permission the role ticks is queued by TS.
    if spec.write {
        if let Some(p) = spec.required {
            if scope.must_ask(p) {
                return Out::Fallback("needs approval (TS queues it)".into());
            }
        }
    }
    // `requireStepUp`: after approval (a role that would queue is never asked to step up).
    if step_up_check {
        if session.session_id.starts_with("mobile:") {
            return Out::Fallback("STEP_UP_ENFORCE is on, sensitive action from an app session: TS checks step-up".into());
        }
        let at = match tx.query_opt("select reauthenticated_at from session where id = $1", &[&session.session_id]).await {
            Ok(r) => r.map(|r| r.get::<_, chrono::DateTime<chrono::Utc>>(0)),
            Err(e) => return Out::Fallback(format!("db: {e}")),
        };
        if !step_up::fresh(at, now) {
            return Out::Err(step_up::required(path));
        }
    }
    let ctx = Ctx { tx: &tx, scope: &scope, session: &session, headers, keys: &st.keys, redis: st.redis.as_ref() };
    // Jobs a call queues with `afterCommit` are added once its transaction has committed; work it
    // leaves with `after_rollback` runs only when it fails (procs/after_rollback.rs).
    let ((out, jobs), undo) = procs::after_rollback::scope(procs::run_with_after_commit(procs::call(&ctx, path, input))).await;
    let out = match out {
        Out::Ok(v) => match tx.commit().await {
            Ok(()) => {
                procs::flush_after_commit(jobs).await;
                Out::Ok(v)
            }
            Err(e) => Out::Err(rpc::RpcError::new("INTERNAL_SERVER_ERROR", 500, format!("{e}"))),
        },
        other => {
            drop(tx); // rolls back
            other
        }
    };
    if matches!(out, Out::Err(_)) && !undo.is_empty() {
        procs::after_rollback::run(&st.pool, &sid, undo).await;
    }
    out
}

/// `POST /api/rpc/__batch__` with `x-orpc-batch: streaming|buffered`: oRPC's batch format
/// (`BatchHandlerPlugin`, at most 10 items). Each item runs like a single call (its own
/// transaction), all at once; the answer lists them in finishing order, each with its `index`.
/// An item api-rs cannot answer comes back as `status: 501` with the item header
/// `x-api-rs: fallback` (nothing was done for it): the admin's hook sends exactly those items to
/// TS. Streaming answers as an event stream (`event: message` per item), buffered as JSON; the
/// outer status is 207 and an item's status is left out when it equals it, like oRPC.
async fn rpc_batch(State(st): State<Arc<AppState>>, headers: HeaderMap, body: Bytes) -> Response {
    if cross_origin(&headers) {
        return next_routes::text(403, "Forbidden");
    }
    let mode = match headers.get("x-orpc-batch").and_then(|v| v.to_str().ok()) {
        None => return rpc::fallback("batch without x-orpc-batch"),
        Some("buffered") => "buffered",
        Some(_) => "streaming",
    };
    let bad = || {
        text(
            StatusCode::BAD_REQUEST,
            "Invalid batch request, this could be caused by a malformed request body or a missing header",
        )
    };
    let Ok(serde_json::Value::Array(items)) = serde_json::from_slice::<serde_json::Value>(&body) else {
        return bad();
    };
    if items.len() > 10 {
        return text(StatusCode::PAYLOAD_TOO_LARGE, "Batch request size exceeds the maximum allowed size");
    }
    let mut parsed = Vec::with_capacity(items.len());
    for it in &items {
        let Some(url) = it.get("url").and_then(|u| u.as_str()) else { return bad() };
        let method = it.get("method").and_then(|m| m.as_str()).unwrap_or("POST").to_ascii_uppercase();
        let mut h = headers.clone();
        if let Some(serde_json::Value::Object(ih)) = it.get("headers") {
            for (k, v) in ih {
                let val = match v {
                    serde_json::Value::String(s) => s.clone(),
                    serde_json::Value::Array(a) => a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", "),
                    _ => continue,
                };
                if let (Ok(name), Ok(val)) = (
                    axum::http::HeaderName::from_bytes(k.as_bytes()),
                    axum::http::HeaderValue::from_str(&val),
                ) {
                    h.insert(name, val);
                }
            }
        }
        parsed.push((url.to_string(), method, h, it.get("body").cloned()));
    }
    let mut set = tokio::task::JoinSet::new();
    for (index, (url, method, h, body)) in parsed.into_iter().enumerate() {
        let st = st.clone();
        set.spawn(async move {
            let started = Instant::now();
            let (path, query) = split_url(&url);
            let out = match path.strip_prefix("/api/rpc/") {
                None => Out::Fallback("batch item outside /api/rpc".into()),
                Some(rest) => {
                    let p = rest.trim_matches('/').replace('/', ".");
                    let input = if method == "GET" {
                        rpc::input_of(query_param(&query, "data").unwrap_or_default().as_bytes())
                    } else {
                        match &body {
                            None => Ok(serde_json::Value::Null),
                            Some(b) => rpc::input_of(b.to_string().as_bytes()),
                        }
                    };
                    match input {
                        Err(r) => Out::Fallback(r),
                        Ok(input) => {
                            let o = run(&st, &p, &h, input).await;
                            let tag = match &o {
                                Out::Ok(_) => "ok".to_string(),
                                Out::Err(e) => e.code.to_string(),
                                Out::Fallback(r) => {
                                    gaps::record(&p, r);
                                    format!("fallback ({r})")
                                }
                            };
                            println!("rpc {p} {tag} {:.1}ms (batch)", started.elapsed().as_secs_f64() * 1000.0);
                            o
                        }
                    }
                }
            };
            let (status, hs, body) = rpc::parts(&out);
            let mut item = serde_json::Map::new();
            item.insert("index".into(), serde_json::json!(index));
            if status != 207 {
                item.insert("status".into(), serde_json::json!(status));
            }
            if !hs.is_empty() {
                let m: serde_json::Map<String, serde_json::Value> =
                    hs.into_iter().map(|(k, v)| (k.to_string(), serde_json::Value::String(v))).collect();
                item.insert("headers".into(), serde_json::Value::Object(m));
            }
            item.insert("body".into(), body);
            serde_json::Value::Object(item)
        });
    }
    let mut done = Vec::new();
    while let Some(r) = set.join_next().await {
        if let Ok(v) = r {
            done.push(v);
        }
    }
    let (ctype, payload) = if mode == "buffered" {
        ("application/json", serde_json::Value::Array(done).to_string())
    } else {
        let mut s = String::from(": \n\n");
        for v in done {
            s.push_str("event: message\ndata: ");
            s.push_str(&v.to_string());
            s.push_str("\n\n");
        }
        ("text/event-stream", s)
    };
    let mut r = Response::new(axum::body::Body::from(payload));
    *r.status_mut() = StatusCode::MULTI_STATUS;
    r.headers_mut().insert(axum::http::header::CONTENT_TYPE, axum::http::HeaderValue::from_static(ctype));
    r.headers_mut().insert("x-api-rs", axum::http::HeaderValue::from_static("1"));
    r
}

fn text(status: StatusCode, body: &'static str) -> Response {
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = status;
    r.headers_mut().insert("x-api-rs", axum::http::HeaderValue::from_static("1"));
    r
}

/// `http://host/api/rpc/a/b?data=..` → (`/api/rpc/a/b`, `data=..`).
fn split_url(url: &str) -> (String, String) {
    let after = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let path_q = after.find('/').map(|i| &after[i..]).unwrap_or("/");
    let path_q = path_q.split('#').next().unwrap_or("");
    match path_q.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (path_q.to_string(), String::new()),
    }
}

/// The last value of `key` in a query string, decoded like `URLSearchParams`.
fn query_param(q: &str, key: &str) -> Option<String> {
    let mut found = None;
    for pair in q.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let dec = |s: &str| {
            percent_encoding::percent_decode_str(&s.replace('+', " ")).decode_utf8_lossy().into_owned()
        };
        if dec(k) == key {
            found = Some(dec(v));
        }
    }
    found
}

async fn healthz(State(st): State<Arc<AppState>>) -> impl IntoResponse {
    match st.pool.get().await {
        Ok(c) if c.query_one("select 1", &[]).await.is_ok() => (StatusCode::OK, "ok"),
        _ => (StatusCode::SERVICE_UNAVAILABLE, "db down"),
    }
}

/// The admin's probe `GET /api/health` (apps/admin/src/app/api/health/route.ts): `{ ok, db }`
/// from one `select 1`, 200 or 503. Only the database, never behind auth.
async fn api_health(State(st): State<Arc<AppState>>) -> Response {
    let ok = match st.pool.get().await {
        Ok(c) => c.query_one("select 1", &[]).await.is_ok(),
        Err(_) => false,
    };
    health_body(ok)
}

fn health_body(ok: bool) -> Response {
    let status = if ok { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (status, axum::Json(serde_json::json!({ "ok": ok, "db": ok }))).into_response()
}

/// The procedures api-rs answers, for the admin's proxy (`GET /api/rpc-ported`).
async fn ported() -> impl IntoResponse {
    let list: Vec<&str> = procs::PORTED.iter().chain(procs::kit_routes::ROUTES).chain(procs::kit_routes_b::ROUTES).chain(procs::kit_routes_writes::ROUTES).chain(procs::kit_routes_wave_orders::ROUTES).map(|(p, _)| *p).collect();
    axum::Json(list)
}

/// Counts a single call TS has to answer (`gaps`). Batch items are counted in `rpc_batch`.
async fn note_fallback(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let path = req.uri().path().to_string();
    let res = next.run(req).await;
    if res.headers().get("x-api-rs").is_some_and(|v| v == "fallback") {
        let reason = res.headers().get("x-api-rs-reason").and_then(|v| v.to_str().ok()).unwrap_or("unknown");
        gaps::record(&gaps::procedure_of(&path), reason);
    }
    res
}

/// Hands every admin call back to TS while the database login is not held by row-level
/// security (rls.rs). `/healthz` and the ported list still answer.
async fn rls_gate(State(st): State<Arc<AppState>>, req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let path = req.uri().path();
    // The plain routes that read the database (next_routes) wait for it too.
    let db_route = path.starts_with("/api/shipments/") || path.starts_with("/api/apps/") || path == "/api/uploads" || path.starts_with("/api/v1/") || path.starts_with("/api/mcp/") || path == "/api/github/webhook" || path.starts_with("/api/channels/");
    if (path.starts_with("/api/rpc/") || path.starts_with("/api/auth/") || db_route) && !RLS.ok(&st.pool).await {
        return rpc::fallback(rls::REASON);
    }
    next.run(req).await
}

static RLS: rls::Guard = rls::Guard::new();

#[tokio::main]
async fn main() {
    let url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
    let secret = std::env::var("AUTH_SECRET").unwrap_or_default();
    if secret.is_empty() {
        eprintln!("api-rs: AUTH_SECRET is not set; every cookie call answers UNAUTHORIZED");
    }
    let cfg: tokio_postgres::Config = url.parse().expect("DATABASE_URL");
    let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    let size = std::env::var("POOL").ok().and_then(|s| s.parse().ok()).unwrap_or(10);
    let pool = Pool::builder(mgr).max_size(size).build().expect("pool");
    gaps::spawn_flusher(pool.clone());
    let state = Arc::new(AppState { pool, secret, keys: crypto::Keyring::from_env(),
        redis: std::env::var("REDIS_URL").ok().and_then(|u| redis::Redis::from_url(&u)),
        owner: std::env::var("DATABASE_URL_OWNER").ok().filter(|u| !u.trim().is_empty()).and_then(|u| {
            let cfg: tokio_postgres::Config = u.parse().ok()?;
            let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
            Pool::builder(mgr).max_size(2).build().ok()
        }),
    });
    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/api/health", get(api_health))
        .route("/api/apps/gst-invoices/fonts/{*file}", get(procs::pdf_font::serve_preview_font))
        .route("/api/rpc-ported", get(ported))
        .route("/api/rpc/__batch__", post(rpc_batch))
        .route("/api/rpc/{*rest}", post(rpc_post).get(rpc_get))
        // A purchase document up to 15 MB (the TS limit) as multipart, with room for the form.
        .route(
            "/api/rpc/purchaseDocuments/upload",
            post(rpc_upload).layer(axum::extract::DefaultBodyLimit::max(17 * 1024 * 1024)),
        )
        // The admin Inbox's live stream (SSE), like `app/api/inbox/stream/route.ts`. Off until routed.
        .route("/api/inbox/stream", get(procs::inbox_stream::serve))
        // Merchant sign-in (Better Auth compatible), `src/ba`; unported paths answer 501 fallback.
        .route("/api/auth/{*rest}", get(ba::handle).post(ba::handle))
        // The admin's plain Next routes, each off until its group is in API_RS_ROUTES (next_routes).
        .route("/api/shipments/{id}/label", get(next_routes::label::get))
        .route("/api/apps/google-search-console/oauth/callback", get(next_routes::oauth::search_console))
        .route("/api/apps/razorpay/oauth/callback", get(next_routes::oauth::razorpay))
        .route("/api/platform/meta/deletion", get(next_routes::meta_deletion::get))
        // Razorpay UPI AutoPay (group `autopay`); the handler checks the body size itself.
        .route("/api/billing/autopay-webhook", post(next_routes::autopay::post).layer(axum::extract::DefaultBodyLimit::disable()))
        // An mp4 up to 100 MB: the handler reads the body itself and stops at the media's limit.
        .route("/api/uploads", axum::routing::put(next_routes::uploads::put).layer(axum::extract::DefaultBodyLimit::disable()))
        .route("/uploads/{*key}", get(next_routes::uploads::get))
        // The store API for access tokens, reads only (group `v1-read`); the handler checks the
        // body size itself and hands a bigger one back (Next sets no limit there).
        .route("/api/v1/{*rest}", axum::routing::any(next_routes::v1::handle).layer(axum::extract::DefaultBodyLimit::disable()))
        // The store's MCP server (group `mcp`); the handler checks the body size itself.
        .route("/api/channels/{provider}/callback", get(next_routes::channels::get))
        .route("/api/github/webhook", axum::routing::any(next_routes::github::handle))
        .route("/.well-known/oauth-authorization-server", axum::routing::any(next_routes::mcp::authorization_server))
        .route("/.well-known/oauth-protected-resource/api/mcp/{store}", axum::routing::any(next_routes::mcp::protected_resource))
        .route("/api/apps/shopify-import/launch", axum::routing::any(next_routes::shopify_install::launch))
        .route("/api/apps/shopify-import/oauth/callback", axum::routing::any(next_routes::shopify_install::callback))
        .route("/api/apps/shopify-import/oauth/claim", axum::routing::any(next_routes::shopify_install::claim))
        .route("/api/mcp/{store}/download", axum::routing::any(next_routes::mcp_download::handle))
        .route("/api/mcp/{store}", axum::routing::any(next_routes::mcp::handle).layer(axum::extract::DefaultBodyLimit::disable()))
        // Development sign-in code readback (404 unless DEV_LOGIN_OTP=1, never in production).
        // The MCP OAuth endpoints: every method, so a switched-off route hands back (501) instead
        // of axum's 405; bodies are capped inside (the default limit's 413 would not hand back).
        .route("/api/oauth/register", axum::routing::any(next_routes::admin_oauth::register_route).layer(axum::extract::DefaultBodyLimit::disable()))
        .route("/api/oauth/token", axum::routing::any(next_routes::admin_oauth::token_route).layer(axum::extract::DefaultBodyLimit::disable()))
        .route("/api/oauth/revoke", axum::routing::any(next_routes::admin_oauth::revoke_route).layer(axum::extract::DefaultBodyLimit::disable()))
        .route("/api/dev/otp", get(ba::devotp::handle))
        // axum's 2 MB default would answer 413 to a profile photo near its limit
        // (`AVATAR_DATA_URL_MAX` is 2,796,227 characters); 4 MiB covers it with its JSON.
        .layer(axum::extract::DefaultBodyLimit::max(4 * 1024 * 1024))
        // Hand-back log (`gaps`): every `x-api-rs: fallback` answer, counted per procedure.
        .layer(axum::middleware::from_fn_with_state(state.clone(), rls_gate))
        .layer(axum::middleware::from_fn(note_fallback))
        .with_state(state);
    let port: u16 = std::env::var("PORT").ok().and_then(|s| s.parse().ok()).unwrap_or(4640);
    let bind = std::env::var("BIND").unwrap_or_else(|_| "127.0.0.1".into());
    let listener = tokio::net::TcpListener::bind(format!("{bind}:{port}")).await.expect("bind");
    println!("api-rs listening on {bind}:{port}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("serve");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_get_refused_like_strict_get_method_plugin() {
        let e = get_answer("/api/rpc/orders/list", None).unwrap();
        assert_eq!((e.code, e.status, e.message.as_str()), ("METHOD_NOT_SUPPORTED", 405, "Method Not Supported"));
        assert_eq!(get_answer("/api/rpc/orders/list/", Some("data=")).unwrap().status, 405);
        let q = "data=%7B%22json%22%3A%7B%22page%22%3A1%7D%7D";
        assert_eq!(get_answer("/api/rpc/orders/list", Some(q)).unwrap().status, 405);
        // The last `data` counts; `null` throws in decode (400), bad JSON and meta go to TS.
        assert_eq!(get_answer("/api/rpc/orders/list", Some("data=x&data=null")).unwrap().status, 400);
        assert_eq!(get_answer("/api/rpc/orders/list", Some("data=null&data=")).unwrap().status, 405);
        assert!(get_answer("/api/rpc/orders/list", Some("data=%7B")).is_err());
        assert!(get_answer("/api/rpc/orders/list", Some("data=%7B%22json%22%3A1%2C%22meta%22%3A%5B%5B1%5D%5D%7D")).is_err());
        assert_eq!(get_answer("/api/rpc/orders/list", Some("data=%7B%22json%22%3A1%2C%22meta%22%3A%5B%5D%7D")).unwrap().status, 405);
        // Paths api-rs cannot match exactly like oRPC, or does not list.
        assert!(get_answer("/api/rpc/orders%2Flist", None).is_err());
        assert!(get_answer("/api/rpc/orders//list", None).is_err());
        assert!(get_answer("/api/rpc/orders/nope", None).is_err());
        assert!(get_answer("/api/rpc/", None).is_err());
        assert!(get_answer("/api/rpc/__batch__", None).is_err());
    }

    #[test]
    fn cross_origin_like_request_site() {
        let h = |vals: &[&str]| {
            let mut m = HeaderMap::new();
            for v in vals {
                m.append("sec-fetch-site", v.parse().unwrap());
            }
            m
        };
        assert!(!cross_origin(&h(&[])));
        assert!(!cross_origin(&h(&["same-origin"])));
        assert!(!cross_origin(&h(&["none"])));
        assert!(!cross_origin(&h(&[" same-origin\t"])));
        assert!(cross_origin(&h(&["same-site"])));
        assert!(cross_origin(&h(&["cross-site"])));
        assert!(cross_origin(&h(&["Same-Origin"])));
        assert!(cross_origin(&h(&[""])));
        assert!(cross_origin(&h(&["same-origin", "same-origin"])));
    }

    #[tokio::test]
    async fn api_health_body_like_the_admin() {
        for (ok, status, text) in [(true, StatusCode::OK, r#"{"ok":true,"db":true}"#), (false, StatusCode::SERVICE_UNAVAILABLE, r#"{"ok":false,"db":false}"#)] {
            let r = health_body(ok);
            assert_eq!(r.status(), status);
            assert_eq!(r.headers()["content-type"], "application/json");
            let body = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
            assert_eq!(std::str::from_utf8(&body).unwrap(), text);
        }
    }
}
