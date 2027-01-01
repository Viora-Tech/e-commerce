//! `POST /api/v1/<router>/<procedure>`: the store API for scripts (Settings → MCP & API →
//! Access tokens), `apps/admin/src/app/api/v1/[[...rest]]/route.ts`. Group `v1-read`.
//!
//! Rust answers only the reads: a path listed in `v1_list.rs` (TS's catalogue calls it a read,
//! tokens may use it, `recordChange` leaves it alone) that api-rs has ported as a read
//! (`procs::spec`, `write: false`). Every other path, every GET (oRPC's GET rules are TS's), any
//! other method, a write and anything below that Rust cannot do exactly like TS hands back
//! (`501 x-api-rs: fallback`) and the admin-spa server replays it on the Next route.
//!
//! In TS order, for a listed path:
//! 1. `Authorization: Bearer <token>` (`/^Bearer\s+(\S+)$/i`), else 401
//!    `{"error":"Send an access token: Authorization: Bearer kmc_live_…"}`.
//! 2. `authenticateApiToken` (packages/core/src/api-access/service.ts): the `kmc_live_` / `kmo_`
//!    prefix, SHA-256 hex looked up through `api_grant_for_access` (SECURITY DEFINER, no store
//!    yet), then in the grant's store: revoked or gone → 401 `Unknown access token`; expired →
//!    hand back (TS writes the one "token expired" activity row and answers 401); the member must
//!    still be on the store's team (`memberAccess`), the user and the store's organization must
//!    exist; permissions = the grant's areas (`permissionsForScopes`) ∩ the role (owner: all).
//!    `last_used_at` / `last_ip` (masked) are written at most once a minute, like TS.
//! 3. The rate limit: 120 calls a minute per grant, the same Redis sorted set as TS
//!    (`ratelimit:api:<grantId>`, `createRedisRateLimitStore`), else 429
//!    `{"error":"Too many requests for this token"}` with `retry-after`. No Redis on api-rs →
//!    hand back before anything is read. A hit api-rs counted and then handed back is taken out
//!    again, so TS's own count of the replay is the only one.
//! 4. The procedure, as the token's member (`memberProcedure`): the store from the member's
//!    organization, the role's access, capped by the token (`Scope::token`); a procedure that
//!    names no permission refuses a token (`Access tokens cannot use this`). No step-up (TS skips
//!    it for tokens). The request's cookies are never read or passed on.
//! 5. After it succeeded, in the same transaction: `logTokenCall` (one `read` activity row per
//!    grant and procedure per ten minutes; a read behind a permission that is not `.read` logs a
//!    `change` row, like TS).
use super::{enabled, off};
use crate::auth::Session;
use crate::rpc::{self, Out, RpcError};
use crate::scope::{self, Member};
use crate::AppState;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub const GROUP: &str = "v1-read";

/// `API_RATE_LIMIT` (packages/core/src/api-access/client.ts).
const RATE_LIMIT: i64 = 120;
const RATE_WINDOW_MS: i64 = 60_000;
/// `TOUCH_EVERY_MS`: `last_used_at` at most once a minute.
const TOUCH_EVERY_MS: i64 = 60_000;
/// `READ_COALESCE_MS`: one read row per grant and tool per ten minutes.
const READ_COALESCE_MS: i64 = 10 * 60_000;
/// The admin's default body limit; a bigger body hands back (Next has none of its own).
const BODY_MAX: usize = 4 * 1024 * 1024;

/// Listed reads whose TS handler asks Better Auth with the request's cookie
/// (`context.auth.api.listInvitations` / `getFullOrganization`, routers/staff.ts): a token has
/// none, so TS fails them; api-rs answers them only for a session, and hands these back.
const SESSION_ONLY: &[&str] = &["staff.invitations", "staff.members"];

const MISSING: &str = "Send an access token: Authorization: Bearer kmc_live_…";
const UNKNOWN: &str = "Unknown access token";
const TOO_MANY: &str = "Too many requests for this token";

/// `AREA_PERMISSIONS` (client.ts): (area, read, write), in `API_AREAS` order.
const AREAS: &[(&str, &[&str], &[&str])] = &[
    ("products", &["products.read"], &["products.write"]),
    ("orders", &["orders.read", "drafts.read"], &["orders.write", "orders.fulfil", "drafts.write"]),
    ("customers", &["customers.read"], &["customers.write"]),
    ("inventory", &["inventory.read"], &["inventory.write"]),
    ("discounts", &["discounts.read"], &["discounts.write"]),
    ("content", &["content.read"], &["content.write"]),
    ("analytics", &["analytics.read"], &[]),
    ("marketing", &["marketing.read"], &["marketing.write"]),
    ("online_store", &["online_store.read"], &["online_store.write", "online_store.publish"]),
    ("settings", &["settings.read", "staff.read", "automations.read", "activity.read"], &["settings.manage", "apps.manage", "automations.write"]),
];

/// Who a token acts for (`ApiPrincipal`), the parts the procedures and the log use.
#[derive(Debug, Clone)]
pub(super) struct Principal {
    pub grant_id: uuid::Uuid,
    pub name: String,
    pub organization_id: String,
    pub user_id: String,
    pub email: String,
    pub user_name: String,
    pub permissions: Vec<String>,
    /// The grant's store, its slug and the grant's areas as stored (MCP reads them).
    pub store_id: uuid::Uuid,
    pub store_slug: String,
    pub scopes: Value,
}

/// The answer the route itself gives: `Response.json({ error }, { status, headers })`.
fn refuse(status: u16, message: &str, retry_after: Option<i64>) -> Response {
    let body = json!({ "error": message }).to_string();
    let mut r = Response::new(axum::body::Body::from(body));
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    r.headers_mut().insert("content-type", HeaderValue::from_static("application/json"));
    if let Some(s) = retry_after {
        if let Ok(v) = HeaderValue::from_str(&s.to_string()) {
            r.headers_mut().insert("retry-after", v);
        }
    }
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `/api/v1/{*rest}`, every method.
pub async fn handle(
    State(st): State<Arc<AppState>>,
    method: Method,
    uri: axum::http::Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !enabled(GROUP) {
        return off(GROUP);
    }
    if method != Method::POST {
        return rpc::fallback("v1: only POST is answered here (oRPC's GET rules are TS's)");
    }
    // The raw path, as TS reads `new URL(request.url).pathname` (`Path` would decode `%2F`, and
    // `orders%2Flist` is a different procedure name there: refused, not `orders.list`).
    let rest = uri.path().strip_prefix("/api/v1/").unwrap_or("");
    let Some(path) = listed_path(rest) else {
        return rpc::fallback("v1: not a listed read");
    };
    let Some(spec) = crate::procs::spec(&path) else {
        return rpc::fallback("v1: not ported");
    };
    if spec.write {
        return rpc::fallback("v1: api-rs has it as a write");
    }
    if SESSION_ONLY.contains(&path.as_str()) {
        return rpc::fallback("v1: TS reads it through Better Auth with the caller's cookie (a token gets an error there)");
    }
    if body.len() > BODY_MAX {
        return rpc::fallback("v1: body over 4 MiB");
    }
    let Some(redis) = st.redis.as_ref() else {
        return rpc::fallback("v1: no REDIS_URL on api-rs (the rate limit is TS's)");
    };
    // Headers TS reads: a value that is not plain ASCII could decode differently there.
    for h in ["authorization", "x-forwarded-for", "x-real-ip"] {
        if headers.get_all(h).iter().any(|v| !v.as_bytes().iter().all(|b| b.is_ascii() && *b != 0)) {
            return rpc::fallback("v1: a header TS reads is not plain ASCII");
        }
    }
    let Some(token) = bearer(super::header(&headers, "authorization").as_deref()) else {
        return refuse(401, MISSING, None);
    };
    let now = now_ms();
    let principal = match authenticate(&st, &token, client_ip(&headers).as_deref(), now).await {
        Ok(Some(p)) => p,
        Ok(None) => return refuse(401, UNKNOWN, None),
        Err(reason) => return rpc::fallback(&reason),
    };
    let key = format!("ratelimit:api:{}", principal.grant_id);
    let hit = match rate_hit(redis, &key, now.timestamp_millis()).await {
        Ok(h) => h,
        Err(reason) => return rpc::fallback(&reason),
    };
    if !hit.ok {
        return refuse(429, TOO_MANY, Some(hit.retry_after_s));
    }
    let input = match rpc::input_of(&body) {
        Ok(v) => v,
        Err(r) => {
            unhit(redis, &key, &hit.member).await;
            return rpc::fallback(&r);
        }
    };
    let started = std::time::Instant::now();
    // No cookie ever reaches a procedure from here: the token is the only identity.
    let mut headers = headers;
    headers.remove(axum::http::header::COOKIE);
    let out = run(&st, &path, spec, &principal, &headers, input).await;
    let tag = match &out {
        Out::Ok(_) => "ok".to_string(),
        Out::Err(e) => e.code.to_string(),
        Out::Fallback(r) => format!("fallback ({r})"),
    };
    println!("v1 {path} {tag} {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    if matches!(out, Out::Fallback(_)) {
        unhit(redis, &key, &hit.member).await;
    }
    rpc::into_response(out)
}

/// `orders/list` → `orders.list` when it is a plain listed path (no encoding, no empty parts).
fn listed_path(rest: &str) -> Option<String> {
    if rest.is_empty() || !rest.split('/').all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')) {
        return None;
    }
    let path = rest.replace('/', ".");
    super::v1_list::V1_READS.binary_search(&path.as_str()).ok().map(|_| path)
}

/// JavaScript's `\s` over ASCII (the header was checked to be ASCII).
fn js_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | 0x0b | 0x0c | b'\r')
}

/// `authorization?.match(/^Bearer\s+(\S+)$/i)?.[1]`.
pub(super) fn bearer(h: Option<&str>) -> Option<String> {
    let h = h?;
    let b = h.as_bytes();
    if b.len() < 7 || !b[..6].eq_ignore_ascii_case(b"bearer") || !js_space(b[6]) {
        return None;
    }
    let rest = &h[6..];
    let tok = rest.trim_start_matches(|c: char| c.is_ascii() && js_space(c as u8));
    if tok.is_empty() || tok.bytes().any(js_space) {
        return None;
    }
    Some(tok.to_string())
}

/// `clientIp` in packages/api/src/mcp/server.ts: the first `x-forwarded-for` entry, else
/// `x-real-ip`; an empty value counts as none.
pub(super) fn client_ip(headers: &HeaderMap) -> Option<String> {
    let first = super::header(headers, "x-forwarded-for").map(|v| v.split(',').next().unwrap_or("").trim().to_string());
    if let Some(f) = first.filter(|f| !f.is_empty()) {
        return Some(f);
    }
    super::header(headers, "x-real-ip").filter(|v| !v.is_empty())
}

/// `maskApiIp`: "13.233.41.7" → "13.233.x.x"; IPv6 keeps its first two groups.
fn mask_ip(ip: Option<&str>) -> Option<String> {
    let ip = ip.filter(|s| !s.is_empty())?;
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())) {
        return Some(format!("{}.{}.x.x", parts[0], parts[1]));
    }
    let groups: Vec<&str> = ip.split(':').filter(|g| !g.is_empty()).collect();
    (groups.len() >= 2).then(|| format!("{}:{}:x", groups[0], groups[1]))
}

/// `new Date()`: milliseconds, like the timestamps TS writes.
pub(super) fn now_ms() -> DateTime<Utc> {
    DateTime::from_timestamp_millis(Utc::now().timestamp_millis()).unwrap_or_else(Utc::now)
}

/// JavaScript truthiness of a JSON value (`if (!access) continue`).
pub(super) fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `permissionsForScopes(scopes)` as a set; None when TS would throw (`scopes[area]` on null).
fn scope_permissions(scopes: &Value) -> Option<Vec<&'static str>> {
    if scopes.is_null() {
        return None;
    }
    let mut out: Vec<&'static str> = Vec::new();
    for (area, read, write) in AREAS {
        // Only an object has areas: an array or a string reads every area as undefined.
        let access = match scopes {
            Value::Object(m) => m.get(*area),
            _ => None,
        };
        let Some(access) = access.filter(|a| truthy(a)) else { continue };
        for p in *read {
            if !out.contains(p) {
                out.push(p);
            }
        }
        if access.as_str() == Some("write") {
            for p in *write {
                if !out.contains(p) {
                    out.push(p);
                }
            }
        }
    }
    Some(out)
}

/// `authenticateApiToken`: Ok(None) for "invalid", Err to hand back (expired: TS writes a row).
pub(super) async fn authenticate(st: &AppState, token: &str, ip: Option<&str>, now: DateTime<Utc>) -> Result<Option<Principal>, String> {
    if !token.starts_with("kmc_live_") && !token.starts_with("kmo_") {
        return Ok(None);
    }
    let hash = hex(&Sha256::digest(token.as_bytes()));
    let db = |e: tokio_postgres::Error| format!("v1 db: {e}");
    let mut client = st.pool.get().await.map_err(|e| format!("v1 pool: {e}"))?;
    let found = client.query("select store_id, grant_id from api_grant_for_access($1)", &[&hash]).await.map_err(db)?;
    let Some(f) = found.first() else { return Ok(None) };
    let store_id: uuid::Uuid = f.get(0);
    let grant_id: uuid::Uuid = f.get(1);
    let tx = client.transaction().await.map_err(db)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id.to_string()]).await.map_err(db)?;
    let Some(g) = tx
        .query_opt(
            "select kind, name, user_id, scopes, access_expires_at, last_used_at, last_ip, revoked_at from api_grant where id = $1",
            &[&grant_id],
        )
        .await
        .map_err(db)?
    else {
        return Ok(None);
    };
    if g.get::<_, Option<DateTime<Utc>>>("revoked_at").is_some() {
        return Ok(None);
    }
    if let Some(exp) = g.get::<_, Option<DateTime<Utc>>>("access_expires_at") {
        if exp.timestamp_millis() <= now.timestamp_millis() {
            return Err("v1: expired token (TS notes it and answers)".into());
        }
    }
    let user_id: String = g.get("user_id");
    // `principalOf`: `memberAccess`, the user, the store's organization.
    let Some(role) = tx
        .query_opt(
            "select r.id, r.slug from store_member sm join role r on r.id = sm.role_id where sm.store_id = $1 and sm.user_id = $2",
            &[&store_id, &user_id],
        )
        .await
        .map_err(db)?
    else {
        return Ok(None);
    };
    let role_id: uuid::Uuid = role.get(0);
    let is_owner = role.get::<_, String>(1) == "owner";
    let held: Vec<String> = if is_owner {
        scope::ALL_PERMISSIONS.iter().map(|p| p.to_string()).collect()
    } else {
        let grants: Vec<String> = tx
            .query("select permission from role_permission where role_id = $1", &[&role_id])
            .await
            .map_err(db)?
            .iter()
            .map(|r| r.get(0))
            .collect();
        scope::sanitise(&grants)
    };
    let Some(who) = tx.query_opt(r#"select email, name from "user" where id = $1"#, &[&user_id]).await.map_err(db)? else {
        return Ok(None);
    };
    let Some(s) = tx.query_opt("select organization_id, slug from store where id = $1", &[&store_id]).await.map_err(db)? else {
        return Ok(None);
    };
    let Some(org) = s.get::<_, Option<String>>(0) else { return Ok(None) };
    let scopes: Value = g.get("scopes");
    let Some(allowed) = scope_permissions(&scopes) else {
        return Err("v1: grant scopes are null (TS throws)".into());
    };
    let permissions: Vec<String> = allowed.iter().filter(|p| held.iter().any(|h| h == *p)).map(|p| p.to_string()).collect();
    let last_used: Option<DateTime<Utc>> = g.get("last_used_at");
    if last_used.is_none_or(|t| now.timestamp_millis() - t.timestamp_millis() > TOUCH_EVERY_MS) {
        let last_ip: Option<String> = g.get("last_ip");
        let masked = mask_ip(ip).or(last_ip);
        tx.execute("update api_grant set last_used_at = $1, last_ip = $2 where id = $3", &[&now, &masked, &grant_id]).await.map_err(db)?;
    }
    tx.commit().await.map_err(db)?;
    Ok(Some(Principal {
        grant_id,
        name: g.get("name"),
        organization_id: org,
        user_id,
        email: who.get(0),
        user_name: who.get(1),
        permissions,
        store_id,
        store_slug: s.get(1),
        scopes,
    }))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub(super) struct Hit {
    pub ok: bool,
    pub retry_after_s: i64,
    pub member: String,
}

/// `checkRateLimit(createRedisRateLimitStore(redis), key, API_RATE_LIMIT)`: the same pipeline.
pub(super) async fn rate_hit(redis: &crate::redis::Redis, key: &str, now: i64) -> Result<Hit, String> {
    use aes_gcm::aead::rand_core::RngCore;
    // `${now}-${Math.random().toString(36).slice(2, 8)}`: six base-36 characters.
    let mut raw = [0u8; 6];
    aes_gcm::aead::OsRng.fill_bytes(&mut raw);
    let tail: String = raw.iter().map(|b| char::from(b"0123456789abcdefghijklmnopqrstuvwxyz"[(*b as usize) % 36])).collect();
    let member = format!("{now}-{tail}");
    let s = |x: &str| x.to_string();
    let cmds = vec![
        vec![s("ZREMRANGEBYSCORE"), s(key), s("0"), (now - RATE_WINDOW_MS).to_string()],
        vec![s("ZADD"), s(key), now.to_string(), member.clone()],
        vec![s("ZRANGE"), s(key), s("0"), s("0"), s("WITHSCORES")],
        vec![s("ZCARD"), s(key)],
        vec![s("PEXPIRE"), s(key), RATE_WINDOW_MS.to_string()],
    ];
    let replies = redis.pipeline(&cmds).await.map_err(|e| format!("v1 redis: {e}"))?;
    use crate::redis::Reply;
    if replies.len() != 5 || replies.iter().any(|r| matches!(r, Reply::Err(_))) {
        return Err("v1 redis: unexpected reply".into());
    }
    let count = match &replies[3] {
        Reply::Int(n) => *n,
        _ => return Err("v1 redis: ZCARD".into()),
    };
    let oldest = match &replies[2] {
        Reply::Arr(Some(a)) if a.len() >= 2 => match &a[1] {
            Reply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|x| x.trim().parse::<f64>().ok()).filter(|f| f.is_finite()),
            _ => None,
        },
        _ => None,
    };
    let oldest = oldest.unwrap_or(now as f64);
    let ok = count <= RATE_LIMIT;
    let retry_ms = if ok { 0.0 } else { (RATE_WINDOW_MS as f64 - (now as f64 - oldest)).max(0.0) };
    // `retryAfterSeconds`: rounded up, at least 1.
    let retry_after_s = ((retry_ms / 1000.0).ceil() as i64).max(1);
    Ok(Hit { ok, retry_after_s, member })
}

/// A hit api-rs counted for a call it then handed back: TS counts the replay itself.
pub(super) async fn unhit(redis: &crate::redis::Redis, key: &str, member: &str) {
    let _ = redis.pipeline(&[vec!["ZREM".to_string(), key.to_string(), member.to_string()]]).await;
}

/// `str.slice(0, n)` in UTF-16 units; None when the cut would split a surrogate pair.
pub(super) fn js_slice(s: &str, n: usize) -> Option<String> {
    let mut units = 0usize;
    let mut out = String::new();
    for c in s.chars() {
        let w = c.len_utf16();
        if units + w > n {
            return (units == n).then_some(out);
        }
        units += w;
        out.push(c);
    }
    Some(out)
}

/// The store procedure as the token's member: `memberProcedure` + `storeProcedureWith`.
pub(super) async fn run(st: &AppState, path: &str, spec: crate::procs::Spec, p: &Principal, headers: &HeaderMap, input: Value) -> Out {
    let session = Session {
        user_id: p.user_id.clone(),
        email: p.email.clone(),
        name: p.user_name.clone(),
        active_organization_id: Some(p.organization_id.clone()),
        session_id: format!("api:{}", p.grant_id),
    };
    let mut client = match st.pool.get().await {
        Ok(c) => c,
        Err(e) => return Out::Fallback(format!("pool: {e}")),
    };
    let member: Member = match scope::membership(&client, &session).await {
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
        .query("select set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)", &[&sid, &actor])
        .await
    {
        return Out::Fallback(format!("db: {e}"));
    }
    let wanted = spec.wanted();
    let mut scope = match scope::scope_for(&tx, member, &[]).await {
        Ok(s) => s,
        Err(o) => return o,
    };
    scope.token = Some(p.permissions.clone());
    if wanted.is_empty() {
        return Out::Err(RpcError::forbidden("Access tokens cannot use this"));
    }
    if !wanted.iter().any(|w| scope.can(w)) {
        let first = wanted[0];
        return Out::Err(
            RpcError::forbidden(format!("Your role does not allow {}", scope::describe(first)))
                .with_data(json!({ "required": first, "role": scope.role_slug })),
        );
    }
    let ctx = crate::Ctx { tx: &tx, scope: &scope, session: &session, headers, keys: &st.keys, redis: st.redis.as_ref() };
    let ((out, jobs), undo) = crate::procs::after_rollback::scope(crate::procs::run_with_after_commit(crate::procs::call(&ctx, path, input))).await;
    let out = match out {
        Out::Ok(v) => match log_call(&tx, scope.member.store_id, p, path, &wanted).await {
            Err(o) => o,
            Ok(()) => match tx.commit().await {
                Ok(()) => {
                    crate::procs::flush_after_commit(jobs).await;
                    Out::Ok(v)
                }
                Err(e) => Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, format!("{e}"))),
            },
        },
        other => {
            drop(tx);
            other
        }
    };
    if matches!(out, Out::Err(_)) && !undo.is_empty() {
        crate::procs::after_rollback::run(&st.pool, &sid, undo).await;
    }
    out
}

/// `logTokenCall`: a read is one row per grant and procedure per ten minutes (`recordApiRead`);
/// a call behind any permission that is not `.read` is a `change` row (`recordApiActivity`).
async fn log_call(tx: &deadpool_postgres::Transaction<'_>, store_id: uuid::Uuid, p: &Principal, path: &str, wanted: &[&str]) -> Result<(), Out> {
    let db = |e: tokio_postgres::Error| Out::Fallback(format!("v1 log: {e}"));
    let at = now_ms();
    let first = path.split('.').next().unwrap_or("");
    let reads = wanted.iter().all(|w| w.ends_with(".read"));
    if reads {
        let since = at - chrono::Duration::milliseconds(READ_COALESCE_MS);
        let recent = tx
            .query_opt(
                "select id from api_activity where kind = 'read' and grant_id = $1 and tool = $2 and created_at >= $3 limit 1",
                &[&p.grant_id, &path, &since],
            )
            .await
            .map_err(db)?;
        if recent.is_some() {
            return Ok(());
        }
    }
    let (kind, verb) = if reads { ("read", "read") } else { ("change", "changed") };
    let Some(summary) = js_slice(&format!("{} {verb} {first}", p.name), 300) else {
        return Err(Out::Fallback("v1 log: summary cut inside a character pair".into()));
    };
    let Some(detail) = js_slice(&format!("API · {path}"), 500) else {
        return Err(Out::Fallback("v1 log: detail cut inside a character pair".into()));
    };
    // `id` is `newId()` (uuidv7) in TS: the same fragment as procs::writes.
    // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
    let sql = format!(
        "insert into api_activity (id, store_id, grant_id, kind, tool, summary, detail, ai_action_id, created_at) values ({}, $1, $2, $3, $4, $5, $6, null, $7)",
        crate::procs::writes::NEW_ID_SQL
    );
    tx.execute(&sql, &[&store_id, &p.grant_id, &kind, &path, &summary, &detail, &at])
    .await
    .map_err(db)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bearer_like_the_ts_regex() {
        assert_eq!(bearer(Some("Bearer kmc_live_abc")).as_deref(), Some("kmc_live_abc"));
        assert_eq!(bearer(Some("bearer   kmc_live_abc")).as_deref(), Some("kmc_live_abc"));
        assert_eq!(bearer(Some("BEARER\tx")).as_deref(), Some("x"));
        assert_eq!(bearer(Some("Bearer")), None);
        assert_eq!(bearer(Some("Bearer ")), None);
        assert_eq!(bearer(Some("Bearerx abc")), None);
        assert_eq!(bearer(Some("Bearer a b")), None);
        assert_eq!(bearer(Some("Bearer abc ")), None);
        assert_eq!(bearer(Some("Basic abc")), None);
        assert_eq!(bearer(None), None);
    }

    #[test]
    fn masks_like_ts() {
        assert_eq!(mask_ip(Some("13.233.41.7")).as_deref(), Some("13.233.x.x"));
        assert_eq!(mask_ip(Some("2001:db8::1")).as_deref(), Some("2001:db8:x"));
        assert_eq!(mask_ip(Some("::1")), None);
        assert_eq!(mask_ip(Some("garbage")), None);
        assert_eq!(mask_ip(Some("1.2.3")), None);
        assert_eq!(mask_ip(Some("")), None);
        assert_eq!(mask_ip(None), None);
    }

    #[test]
    fn scopes_like_permissions_for_scopes() {
        let p = scope_permissions(&json!({ "orders": "read", "settings": "write" })).unwrap();
        assert!(p.contains(&"orders.read") && p.contains(&"drafts.read") && !p.contains(&"orders.write"));
        assert!(p.contains(&"settings.manage") && p.contains(&"activity.read"));
        assert!(scope_permissions(&json!({ "orders": "" })).unwrap().is_empty());
        assert_eq!(scope_permissions(&json!({ "orders": "x" })).unwrap(), vec!["orders.read", "drafts.read"]);
        assert!(scope_permissions(&json!([])).unwrap().is_empty());
        assert!(scope_permissions(&Value::Null).is_none());
    }

    #[test]
    fn listed_paths_only() {
        assert_eq!(listed_path("orders/list").as_deref(), Some("orders.list"));
        assert_eq!(listed_path("orders/list/"), None);
        assert_eq!(listed_path("orders//list"), None);
        assert_eq!(listed_path("orders%2Flist"), None);
        assert_eq!(listed_path("orders/delete"), None);
        assert_eq!(listed_path(""), None);
        let mut sorted = super::super::v1_list::V1_READS.to_vec();
        sorted.sort_unstable();
        assert_eq!(sorted, super::super::v1_list::V1_READS, "binary_search needs the list sorted");
    }

    #[test]
    fn slices_in_utf16_units() {
        assert_eq!(js_slice("abc", 2).as_deref(), Some("ab"));
        assert_eq!(js_slice("a😀b", 3).as_deref(), Some("a😀"));
        assert_eq!(js_slice("a😀b", 2), None);
    }
}
