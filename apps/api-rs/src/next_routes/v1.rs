//! `POST /api/v1/<router>/<procedure>`: the store API for scripts (Settings → MCP & API →
//! Access tokens), `apps/admin/src/app/api/v1/[[...rest]]/route.ts`. Group `v1-read`; group
//! `v1-write` (1 Jan 2027) adds `apiTokenRefusal`'s 403 (`V1_REFUSED`, before the token is read,
//! GET or POST) and the changes in `V1_WRITES` that api-rs has ported as writes: the same steps
//! below, then the handler as the token's member, its `store_activity` row with source `api`
//! (`mcp` for an OAuth token) and ` · via <token name>`, and the token's `change` row. A change
//! from a role that ticks any "Needs approval" box hands back (TS may queue it).
//!
//! A `GET` to a listed path (read or write) goes through steps 1-3 below and is then refused
//! like oRPC's `StrictGetMethodPlugin` (405 `METHOD_NOT_SUPPORTED`, or 400 when `?data=` is
//! `null`); a `data` value TS could decode differently hands back.
//!
//! Rust answers only the reads: a path listed in `v1_list.rs` (TS's catalogue calls it a read,
//! tokens may use it, `recordChange` leaves it alone) that api-rs has ported as a read
//! (`procs::spec`, `write: false`). Every other path, any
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
/// Changes (`V1_WRITES`) and `apiTokenRefusal`'s 403s (`V1_REFUSED`): switched on separately.
pub const GROUP_WRITE: &str = "v1-write";

/// `API_RATE_LIMIT` (packages/core/src/api-access/client.ts).
const RATE_LIMIT: i64 = 120;
const RATE_WINDOW_MS: i64 = 60_000;
/// `TOUCH_EVERY_MS`: `last_used_at` at most once a minute.
const TOUCH_EVERY_MS: i64 = 60_000;
/// `READ_COALESCE_MS`: one read row per grant and tool per ten minutes.
const READ_COALESCE_MS: i64 = 10 * 60_000;
/// The admin's default body limit; a bigger body hands back (Next has none of its own).
const BODY_MAX: usize = 4 * 1024 * 1024;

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
    /// `kind === 'oauth'` (an MCP client's access token): its changes are logged as `mcp`.
    pub oauth: bool,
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
    let reads_on = enabled(GROUP);
    let writes_on = enabled(GROUP_WRITE);
    if !reads_on && !writes_on {
        return off(GROUP);
    }
    // The raw path, as TS reads `new URL(request.url).pathname` (`Path` would decode `%2F`, and
    // `orders%2Flist` is a different procedure name there: refused, not `orders.list`).
    let rest = uri.path().strip_prefix("/api/v1/").unwrap_or("");
    // `apiTokenRefusal` comes first in TS, before the token is read, for GET and POST alike.
    if let Some(message) = refused_path(rest) {
        if !writes_on {
            return off(GROUP_WRITE);
        }
        if method != Method::POST && method != Method::GET {
            return rpc::fallback("v1: only GET and POST reach the route (Next answers the rest)");
        }
        return refuse(403, message, None);
    }
    // A GET runs every step of the route (token, rate limit), then oRPC refuses it: no procedure
    // is marked `method: 'GET'` (`rpc::strict_get_refusal`). The procedure never runs, so a GET
    // needs neither its Rust port nor the body.
    let get = method == Method::GET;
    if method != Method::POST && !get {
        return rpc::fallback("v1: only GET and POST reach the route (Next answers the rest)");
    }
    let (path, write) = match (listed_path(rest), listed_write(rest)) {
        (Some(p), _) => (p, false),
        (None, Some(p)) => (p, true),
        (None, None) => return rpc::fallback("v1: not a listed read or write"),
    };
    if !(if write { writes_on } else { reads_on }) {
        return off(if write { GROUP_WRITE } else { GROUP });
    }
    let spec = if get {
        None
    } else {
        let Some(spec) = crate::procs::spec(&path) else {
            return rpc::fallback("v1: not ported");
        };
        // A listed read api-rs files as a write (it calls a courier, or TS once logged it) runs
        // the same: `record_change` skips every `V1_READS` path and `run` asks no approval for
        // one. A listed write api-rs has as a read would miss TS's change row: TS answers it.
        if write && !spec.write {
            return rpc::fallback("v1: api-rs has it as a read (TS logs it as a change)");
        }
        // A read api-rs files as a write (it may call a courier) runs in Rust only with the switch.
        if !write && spec.write && !api_writes_on_for(super::mcp::entry(&path).and_then(|e| e["area"].as_str()).unwrap_or("")) {
            return rpc::fallback("v1: api-rs files this read as a write (RS_ADMIN_API_WRITES off)");
        }
        if body.len() > BODY_MAX {
            return rpc::fallback("v1: body over 4 MiB");
        }
        Some(spec)
    };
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
    let Some(spec) = spec else {
        // GET: TS counted the call too, so the hit stays unless TS has to answer.
        return match rpc::strict_get_refusal(uri.query()) {
            Ok(e) => {
                println!("v1 GET {path} {}", e.code);
                rpc::into_response(Out::Err(e))
            }
            Err(r) => {
                unhit(redis, &key, &hit.member).await;
                rpc::fallback(&format!("v1: {r}"))
            }
        };
    };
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

/// `orders/list` → `orders.list` for a plain path (no encoding, no empty parts).
fn plain_path(rest: &str) -> Option<String> {
    if rest.is_empty() || !rest.split('/').all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')) {
        return None;
    }
    Some(rest.replace('/', "."))
}

/// A plain path listed in `V1_READS`.
fn listed_path(rest: &str) -> Option<String> {
    plain_path(rest).filter(|p| super::v1_list::V1_READS.binary_search(&p.as_str()).is_ok())
}

/// A plain path listed in `V1_WRITES`.
fn listed_write(rest: &str) -> Option<String> {
    plain_path(rest).filter(|p| super::v1_list::V1_WRITES.binary_search(&p.as_str()).is_ok())
}

/// `apiTokenRefusal`'s message for a plain path it refuses (`V1_REFUSED`).
fn refused_path(rest: &str) -> Option<&'static str> {
    let p = plain_path(rest)?;
    let list = super::v1_list::V1_REFUSED;
    list.binary_search_by(|(k, _)| (*k).cmp(p.as_str())).ok().map(|i| list[i].1)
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
    let Some(p) = principal_of(&tx, store_id, grant_id, &g).await? else { return Ok(None) };
    let last_used: Option<DateTime<Utc>> = g.get("last_used_at");
    if last_used.is_none_or(|t| now.timestamp_millis() - t.timestamp_millis() > TOUCH_EVERY_MS) {
        let last_ip: Option<String> = g.get("last_ip");
        let masked = mask_ip(ip).or(last_ip);
        tx.execute("update api_grant set last_used_at = $1, last_ip = $2 where id = $3", &[&now, &masked, &grant_id]).await.map_err(db)?;
    }
    tx.commit().await.map_err(db)?;
    Ok(Some(p))
}

/// `principalForGrant` (core api-access): a grant still in force, by id (an MCP download link
/// carries the grant, not the token). Revoked, or lapsed (a token's access expiry, an OAuth
/// grant's refresh expiry): None. Nothing is written (no touch, unlike `authenticate`).
pub(super) async fn principal_for_grant(st: &AppState, store_id: uuid::Uuid, grant_id: uuid::Uuid, now: DateTime<Utc>) -> Result<Option<Principal>, String> {
    let db = |e: tokio_postgres::Error| format!("grant db: {e}");
    let mut client = st.pool.get().await.map_err(|e| format!("grant pool: {e}"))?;
    let tx = client.transaction().await.map_err(db)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id.to_string()]).await.map_err(db)?;
    let Some(g) = tx
        .query_opt("select kind, name, user_id, scopes, access_expires_at, refresh_expires_at, revoked_at from api_grant where id = $1", &[&grant_id])
        .await
        .map_err(db)?
    else {
        return Ok(None);
    };
    if g.get::<_, Option<DateTime<Utc>>>("revoked_at").is_some() {
        return Ok(None);
    }
    let kind: String = g.get("kind");
    let lapsed: Option<DateTime<Utc>> = if kind == "token" { g.get("access_expires_at") } else { g.get("refresh_expires_at") };
    if lapsed.is_some_and(|t| t.timestamp_millis() <= now.timestamp_millis()) {
        return Ok(None);
    }
    let p = principal_of(&tx, store_id, grant_id, &g).await?;
    tx.commit().await.map_err(db)?;
    Ok(p)
}

/// `principalOf`: the grant's member (still on the team), their role ∩ the grant's areas. Reads
/// `kind`, `name`, `user_id` and `scopes` of the grant row `g`.
async fn principal_of(tx: &deadpool_postgres::Transaction<'_>, store_id: uuid::Uuid, grant_id: uuid::Uuid, g: &tokio_postgres::Row) -> Result<Option<Principal>, String> {
    let db = |e: tokio_postgres::Error| format!("v1 db: {e}");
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
        oauth: g.get::<_, String>("kind") == "oauth",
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
    rate_hit_rule(redis, key, now, RATE_LIMIT, RATE_WINDOW_MS).await
}

/// `checkRateLimit` on the Redis store for any rule (`{ limit, windowMs }`).
pub(super) async fn rate_hit_rule(redis: &crate::redis::Redis, key: &str, now: i64, limit: i64, window_ms: i64) -> Result<Hit, String> {
    use aes_gcm::aead::rand_core::RngCore;
    // `${now}-${Math.random().toString(36).slice(2, 8)}`: six base-36 characters.
    let mut raw = [0u8; 6];
    aes_gcm::aead::OsRng.fill_bytes(&mut raw);
    let tail: String = raw.iter().map(|b| char::from(b"0123456789abcdefghijklmnopqrstuvwxyz"[(*b as usize) % 36])).collect();
    let member = format!("{now}-{tail}");
    let s = |x: &str| x.to_string();
    let cmds = vec![
        vec![s("ZREMRANGEBYSCORE"), s(key), s("0"), (now - window_ms).to_string()],
        vec![s("ZADD"), s(key), now.to_string(), member.clone()],
        vec![s("ZRANGE"), s(key), s("0"), s("0"), s("WITHSCORES")],
        vec![s("ZCARD"), s(key)],
        vec![s("PEXPIRE"), s(key), window_ms.to_string()],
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
    let ok = count <= limit;
    let retry_ms = if ok { 0.0 } else { (window_ms as f64 - (now as f64 - oldest)).max(0.0) };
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
    run_checked(st, path, spec, p, headers, input, None).await
}

/// Switch `RS_ADMIN_API_WRITES=1` (off by default): MCP `runAction` writes, and the listed reads
/// api-rs files as writes, run in Rust. Off, they hand back to Next as before 3 Jan 2027.
pub const API_WRITES_SWITCH: &str = "RS_ADMIN_API_WRITES";

pub(super) fn api_writes_on() -> bool {
    super::switch(API_WRITES_SWITCH)
}

/// Optional, with the switch on: the MCP & API areas (`products`, `orders`, `content`, … as in
/// `AREAS`, the catalogue's `area`) whose changes run in Rust, comma-separated. Unset or blank:
/// every area. For turning the writes on one area at a time.
pub const API_WRITES_AREAS: &str = "RS_ADMIN_API_WRITES_AREAS";

/// [`api_writes_on`] for a call in `area` (see [`API_WRITES_AREAS`]).
pub(super) fn api_writes_on_for(area: &str) -> bool {
    api_writes_on() && area_listed(std::env::var(API_WRITES_AREAS).ok().as_deref(), area)
}

fn area_listed(list: Option<&str>, area: &str) -> bool {
    match list.map(str::trim).filter(|l| !l.is_empty()) {
        None => true,
        Some(l) => !area.is_empty() && l.split(',').map(str::trim).any(|a| a == area),
    }
}

/// A caller's say before the call's outcome is final (MCP `runAction`): `ok` sees a successful
/// answer before anything is committed, `err` a refusal before its after-rollback notes are
/// written. A reason from either rolls everything back and hands the call to TS with nothing
/// written, so TS's replay is the only run. Not asked once the call sent a request that may
/// change something outside (`procs::sent_out`: a courier booking, a message, a gateway call):
/// TS's replay would send it again, so the outcome stands and the caller answers it.
pub(super) struct Check<'a> {
    pub ok: &'a (dyn Fn(&crate::rpc::V) -> Option<String> + Sync),
    pub err: &'a (dyn Fn(&RpcError) -> Option<String> + Sync),
}

/// `run`, with the caller's `check` (see [`Check`]).
pub(super) async fn run_checked(st: &AppState, path: &str, spec: crate::procs::Spec, p: &Principal, headers: &HeaderMap, input: Value, check: Option<Check<'_>>) -> Out {
    run_checked_sent(st, path, spec, p, headers, input, check).await.0
}

/// [`run_checked`], and whether the procedure sent a request that may change something outside
/// (`procs::sent_out`); then `check` was not asked and the outcome stands.
pub(super) async fn run_checked_sent(st: &AppState, path: &str, spec: crate::procs::Spec, p: &Principal, headers: &HeaderMap, input: Value, check: Option<Check<'_>>) -> (Out, bool) {
    let (out, sent) = crate::procs::sent_out::watch(run_checked_inner(st, path, spec, p, headers, input, check)).await;
    (out, sent)
}

async fn run_checked_inner(st: &AppState, path: &str, spec: crate::procs::Spec, p: &Principal, headers: &HeaderMap, input: Value, check: Option<Check<'_>>) -> Out {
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
    scope.via = Some((p.name.clone(), if p.oauth { "mcp" } else { "api" }));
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
    // `waitsForApproval`: TS queues a change whose permission (or an extra grant its input needs,
    // `alsoHeld`) the role ticks "Needs approval" for, with the token's `approval` row. api-rs
    // knows only the procedure's own permission, so a change from any role with ticks goes to TS.
    // A `V1_READS` path is a read by `isReadPath` too, which a tick never holds back.
    let change = spec.write && super::v1_list::V1_READS.binary_search(&path).is_err();
    if change && !scope.is_owner && !scope.needs_approval.is_empty() {
        return Out::Fallback("v1 write: the role has approval ticks (TS may queue it for approval)".into());
    }
    let ctx = crate::Ctx { tx: &tx, scope: &scope, session: &session, headers, keys: &st.keys, redis: st.redis.as_ref() };
    let ((out, jobs), undo) = crate::procs::after_rollback::scope(crate::procs::run_with_after_commit(crate::procs::call(&ctx, path, input))).await;
    // Once something left for the outside, handing back would send it twice (see `Check`).
    let sent = crate::procs::sent_out::sent();
    if let Some(c) = check.as_ref().filter(|_| !sent) {
        let why = match &out {
            Out::Ok(v) => (c.ok)(v),
            Out::Err(e) => (c.err)(e),
            Out::Fallback(_) => None,
        };
        if let Some(why) = why {
            drop(tx);
            return Out::Fallback(why);
        }
    }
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
    fn writes_and_refusals_listed() {
        assert_eq!(listed_write("orders/addNote").as_deref(), Some("orders.addNote"));
        assert_eq!(listed_write("orders/list"), None);
        assert_eq!(listed_path("orders/addNote"), None);
        assert_eq!(refused_path("staff/invite"), Some("This needs a person: do it in the admin, or ask through MCP so it waits for approval"));
        assert_eq!(refused_path("staff/invite/"), None);
        assert_eq!(refused_path("orders/list"), None);
        let mut w = super::super::v1_list::V1_WRITES.to_vec();
        w.sort_unstable();
        assert_eq!(w, super::super::v1_list::V1_WRITES, "binary_search needs the list sorted");
        let mut r: Vec<&str> = super::super::v1_list::V1_REFUSED.iter().map(|x| x.0).collect();
        r.sort_unstable();
        assert_eq!(r, super::super::v1_list::V1_REFUSED.iter().map(|x| x.0).collect::<Vec<_>>());
    }

    #[test]
    fn write_areas_listed() {
        assert!(area_listed(None, "orders"));
        assert!(area_listed(Some("  "), "orders"));
        assert!(area_listed(Some("content, marketing"), "marketing"));
        assert!(!area_listed(Some("content,marketing"), "orders"));
        assert!(!area_listed(Some("content"), ""));
        assert!(!area_listed(Some("online"), "online_store"));
    }

    #[test]
    fn slices_in_utf16_units() {
        assert_eq!(js_slice("abc", 2).as_deref(), Some("ab"));
        assert_eq!(js_slice("a😀b", 3).as_deref(), Some("a😀"));
        assert_eq!(js_slice("a😀b", 2), None);
    }
}

