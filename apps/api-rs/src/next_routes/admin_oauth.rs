//! The MCP OAuth endpoints, group switch `RS_ADMIN_OAUTH=1` (off by default: every method of the
//! three routes hands back to the Next admin, `501 x-api-rs: fallback`):
//!
//! - `POST|OPTIONS /api/oauth/register` (`apps/admin/src/app/api/oauth/register/route.ts` →
//!   `handleRegister` in packages/api/src/mcp/oauth.ts → `registerOAuthClient` in
//!   packages/core/src/api-access/service.ts): RFC 7591 dynamic registration, 20 an hour per
//!   address (`ratelimit:oauth-register:<ip>` in Redis, the admin's `mcpHost().rateLimit`).
//! - `POST|OPTIONS /api/oauth/token` (`handleToken` → `findOAuthClient`, `clientAuthenticates`,
//!   `exchangeAuthCode`, `refreshOAuthToken`): `authorization_code` with PKCE S256 (the code
//!   `ba/oauth_consent.rs` issues) and `refresh_token` rotation. The access token is `kmo_…`,
//!   stored as its SHA-256 hex, which is exactly what `v1::authenticate` reads.
//! - `POST|OPTIONS /api/oauth/revoke` (`handleRevoke` → `revokeOAuthToken`): always 200.
//!
//! Every answer carries `OAUTH_CORS`. Hand-backs happen before anything is written (or inside the
//! store transaction, which then rolls back): a body or header TS might read differently (not
//! UTF-8, a BOM, JSON serde refuses, Basic credentials Node's lenient base64 or
//! `decodeURIComponent` might read differently, a `null` JSON body TS throws on), a Zod outcome
//! not certain here (a redirect URI the `url` crate cannot parse), no `REDIS_URL`, a database
//! error, a text cut inside a surrogate pair.
//!
//! Two deliberate differences, both only under a race: the code row is read `for update` (two
//! simultaneous exchanges of one code give one grant, not two), and a refresh re-reads the grant
//! `for update` with the presented refresh hash (two simultaneous refreshes with one refresh token
//! rotate once; the loser gets `invalid_grant`, as a sequential replay already does in TS).
//!
//! Secrets (tokens, codes, client secrets) are never logged, never put in a hand-back reason and
//! have no `Debug` impl here: the rows below hold only hashes.
use super::v1;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Arc;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::AppState;

/// The env switch for this group (exactly `1` turns it on).
pub const SWITCH: &str = "RS_ADMIN_OAUTH";

const OAUTH_ACCESS_TTL_MS: i64 = 60 * 60_000;
const OAUTH_REFRESH_TTL_MS: i64 = 30 * 86_400_000;
const ACCESS_PREFIX: &str = "kmo_";
const REFRESH_PREFIX: &str = "kmr_";
const CLIENT_PREFIX: &str = "kmcl_";
const CLIENT_SECRET_PREFIX: &str = "kmcs_";
/// `handleRegister`'s rule: `{ limit: 20, windowMs: 60 * 60_000 }`.
const REGISTER_LIMIT: i64 = 20;
const REGISTER_WINDOW_MS: i64 = 60 * 60_000;
/// Bodies bigger than this hand back (Next reads any size; nothing real is near it).
const BODY_MAX: usize = 256 * 1024;

const CORS: [(&str, &str); 4] = [
    ("access-control-allow-origin", "*"),
    ("access-control-allow-methods", "GET, POST, OPTIONS"),
    ("access-control-allow-headers", "authorization, content-type, mcp-protocol-version"),
    ("access-control-expose-headers", "www-authenticate"),
];

/// A hand-back reason (never holds a secret).
type Back = String;

// ---- responses ---------------------------------------------------------------------------------

fn with_cors(status: u16, body: Option<String>) -> Response {
    let mut r = Response::new(match &body {
        Some(b) => axum::body::Body::from(b.clone()),
        None => axum::body::Body::empty(),
    });
    *r.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let h = r.headers_mut();
    if body.is_some() {
        h.insert("content-type", HeaderValue::from_static("application/json"));
        h.insert("cache-control", HeaderValue::from_static("no-store"));
    }
    for (k, v) in CORS {
        h.insert(k, HeaderValue::from_static(v));
    }
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `json(body, status)`.
fn json_resp(status: u16, body: &Value) -> Response {
    with_cors(status, Some(body.to_string()))
}

/// `oauthFail(error, description, status)`.
fn oauth_fail(error: &str, description: &str, status: u16) -> Response {
    json_resp(status, &json!({ "error": error, "error_description": description }))
}

fn back(why: &str) -> Response {
    crate::rpc::fallback(&format!("oauth: {why}"))
}

// ---- small helpers -----------------------------------------------------------------------------

fn sha_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `newSecret(prefix)`: prefix + base64url of 24 random bytes.
fn new_secret(prefix: &str) -> String {
    use aes_gcm::aead::rand_core::RngCore;
    let mut raw = [0u8; 24];
    aes_gcm::aead::OsRng.fill_bytes(&mut raw);
    format!("{prefix}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw))
}

/// `hintOf(secret)`: `kmc_…` + the last four characters (secrets are ASCII).
fn hint_of(secret: &str) -> String {
    format!("kmc_…{}", &secret[secret.len().saturating_sub(4)..])
}

/// `sameHash`: equal length and `timingSafeEqual`.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

/// JS whitespace (`\s`, `String.prototype.trim`).
fn js_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

fn on() -> bool {
    super::switch(SWITCH)
}

/// Headers TS reads, as plain ASCII (anything else could decode differently there).
fn plain_headers(headers: &HeaderMap, names: &[&str]) -> bool {
    names.iter().all(|h| headers.get_all(*h).iter().all(|v| v.as_bytes().iter().all(|b| b.is_ascii() && *b != 0)))
}

/// The routes' method split: OPTIONS 204, POST handled, anything else answered by Next itself.
fn preflight(method: &Method) -> Option<Response> {
    if *method == Method::OPTIONS {
        return Some(with_cors(204, None));
    }
    if *method != Method::POST {
        return Some(back("Next answers this method itself"));
    }
    None
}

// ---- formOf and Basic credentials --------------------------------------------------------------

/// `formOf(request)`: a JSON body keeps its string values; anything else is read as a form.
fn form_of(headers: &HeaderMap, body: &[u8]) -> Result<HashMap<String, String>, Back> {
    let text = std::str::from_utf8(body).map_err(|_| "body is not UTF-8".to_string())?;
    let ctype = super::header(headers, "content-type").unwrap_or_default();
    if ctype.contains("application/json") {
        // `request.json()` drops a BOM in some runtimes only: TS decides.
        if text.starts_with('\u{feff}') {
            return Err("JSON body starts with a BOM".into());
        }
        // JSON.parse('') and whitespace throw → `.catch(() => ({}))`.
        if text.trim_matches([' ', '\t', '\n', '\r']).is_empty() {
            return Ok(HashMap::new());
        }
        let v: Value = serde_json::from_str(text).map_err(|_| "JSON body serde cannot read (JSON.parse may)".to_string())?;
        return match v {
            // `Object.entries(null)` throws: Next's 500.
            Value::Null => Err("JSON body null (TS throws)".into()),
            Value::Object(m) => Ok(m.into_iter().filter_map(|(k, v)| match v {
                Value::String(s) => Some((k, s)),
                _ => None,
            }).collect()),
            // Arrays and strings give index keys, numbers and booleans nothing: no field TS reads.
            _ => Ok(HashMap::new()),
        };
    }
    // `request.text()` drops a leading BOM; `new URLSearchParams(s)` drops one leading `?`;
    // `Object.fromEntries` keeps the last value of a repeated name.
    let t = text.strip_prefix('\u{feff}').unwrap_or(text);
    let t = t.strip_prefix('?').unwrap_or(t);
    Ok(url::form_urlencoded::parse(t.as_bytes()).into_owned().collect())
}

/// `decodeURIComponent` that refuses what JS would throw on (a bad escape, bytes that are not
/// UTF-8): Err = hand back (TS answers its own 500).
fn decode_uri_component(s: &str) -> Result<String, Back> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = |c: u8| (c as char).to_digit(16);
            match (b.get(i + 1).copied().and_then(hex), b.get(i + 2).copied().and_then(hex)) {
                (Some(h), Some(l)) => out.push((h * 16 + l) as u8),
                _ => return Err("Basic credentials decodeURIComponent would throw".into()),
            }
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "Basic credentials decodeURIComponent would throw".into())
}

/// `basicCredentials(request)`: `/^Basic\s+(\S+)$/i`, base64, `id:secret`, both halves
/// `decodeURIComponent`d. Ok(None) = no Basic credentials; Err = hand back.
fn basic_credentials(auth: Option<&str>) -> Result<Option<(String, String)>, Back> {
    let Some(h) = auth else { return Ok(None) };
    let sp = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | 0x0b | 0x0c | b'\r');
    let b = h.as_bytes();
    if b.len() < 6 || !b[..5].eq_ignore_ascii_case(b"basic") || !sp(b[5]) {
        return Ok(None);
    }
    let tok = h[5..].trim_start_matches(|c: char| c.is_ascii() && sp(c as u8));
    if tok.is_empty() || tok.bytes().any(sp) {
        return Ok(None);
    }
    // Node's base64 decoder skips what it does not know and takes both alphabets: only a value
    // every strict reading agrees on is decided here.
    use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
    let raw = [STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD]
        .iter()
        .find_map(|e| e.decode(tok).ok())
        .ok_or_else(|| "Basic credentials not strict base64 (Node reads it leniently)".to_string())?;
    let decoded = String::from_utf8(raw).map_err(|_| "Basic credentials not UTF-8".to_string())?;
    let Some(at) = decoded.find(':') else { return Ok(None) };
    Ok(Some((decode_uri_component(&decoded[..at])?, decode_uri_component(&decoded[at + 1..])?)))
}

// ---- the store behind the rules (Postgres, or a fake in tests) ---------------------------------

/// An `oauth_client` row, as the token endpoint reads it.
#[derive(Clone)]
pub(crate) struct ClientRow {
    pub client_id: String,
    pub secret_hash: Option<String>,
    pub name: String,
}

/// An `api_auth_code` row (the code itself is never here, only what the checks need).
#[derive(Clone)]
pub(crate) struct CodeRow {
    pub id: Uuid,
    pub client_id: String,
    pub user_id: String,
    pub scopes: Value,
    pub redirect_uri: String,
    pub code_challenge: String,
    pub expires_at: DateTime<Utc>,
    pub used_at: Option<DateTime<Utc>>,
}

/// The `api_grant` columns a refresh reads.
#[derive(Clone)]
pub(crate) struct GrantRow {
    pub client_id: Option<String>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub refresh_expires_at: Option<DateTime<Utc>>,
    pub scopes: Value,
}

/// `newTokens(now).columns`: hashes and lifetimes only.
#[derive(Clone)]
pub(crate) struct TokenCols {
    pub access_hash: String,
    pub access_expires_at: DateTime<Utc>,
    pub refresh_hash: String,
    pub refresh_expires_at: DateTime<Utc>,
}

pub(crate) struct NewClient<'a> {
    pub client_id: &'a str,
    pub secret_hash: Option<&'a str>,
    pub name: &'a str,
    pub redirect_uris: &'a [String],
    pub created_at: DateTime<Utc>,
}

pub(crate) struct NewGrant<'a> {
    pub store_id: Uuid,
    pub name: &'a str,
    pub client_id: &'a str,
    pub user_id: &'a str,
    pub scopes: &'a Value,
    pub hint: &'a str,
    pub cols: &'a TokenCols,
    pub created_at: DateTime<Utc>,
}

pub(crate) struct NewActivity<'a> {
    pub store_id: Uuid,
    pub grant_id: Uuid,
    pub kind: &'static str,
    pub summary: &'a str,
    pub detail: Option<&'a str>,
    pub at: DateTime<Utc>,
}

/// What runs before a store is known (the SECURITY DEFINER lookups of migration 0130 and the
/// platform-wide `oauth_client` table), and `withStore`.
#[allow(async_fn_in_trait)]
pub(crate) trait OAuthDb {
    type Tx<'a>: OAuthTx
    where
        Self: 'a;
    async fn find_client(&mut self, client_id: &str) -> Result<Option<ClientRow>, Back>;
    async fn insert_client(&mut self, c: &NewClient<'_>) -> Result<(), Back>;
    async fn code_store(&mut self, code_hash: &str) -> Result<Option<Uuid>, Back>;
    async fn grant_for_access(&mut self, hash: &str) -> Result<Option<(Uuid, Uuid)>, Back>;
    async fn grant_for_refresh(&mut self, hash: &str) -> Result<Option<(Uuid, Uuid)>, Back>;
    /// `withStore(db, storeId, …)`: a transaction with `app.store_id` set. Dropped = rolled back.
    async fn begin(&mut self, store_id: Uuid) -> Result<Self::Tx<'_>, Back>;
}

/// Inside `withStore`.
#[allow(async_fn_in_trait)]
pub(crate) trait OAuthTx {
    async fn code_for_update(&mut self, code_hash: &str) -> Result<Option<CodeRow>, Back>;
    async fn mark_code_used(&mut self, id: Uuid, now: DateTime<Utc>) -> Result<(), Back>;
    async fn insert_grant(&mut self, g: &NewGrant<'_>) -> Result<Uuid, Back>;
    async fn member_name(&mut self, user_id: &str) -> Result<Option<String>, Back>;
    async fn insert_activity(&mut self, a: &NewActivity<'_>) -> Result<(), Back>;
    /// The grant, locked, only while it still holds this refresh hash.
    async fn grant_for_update(&mut self, id: Uuid, refresh_hash: &str) -> Result<Option<GrantRow>, Back>;
    async fn rotate(&mut self, id: Uuid, cols: &TokenCols) -> Result<(), Back>;
    /// `update api_grant set revoked_at … where id and revoked_at is null returning name`.
    async fn revoke(&mut self, id: Uuid, now: DateTime<Utc>) -> Result<Option<String>, Back>;
    async fn commit(self) -> Result<(), Back>;
}

fn dbe(e: tokio_postgres::Error) -> Back {
    format!("db: {e}")
}

/// The Postgres side: one pooled connection.
pub(crate) struct PgDb(pub deadpool_postgres::Object);

pub(crate) struct PgTx<'a>(deadpool_postgres::Transaction<'a>);

impl OAuthDb for PgDb {
    type Tx<'a> = PgTx<'a>;

    async fn find_client(&mut self, client_id: &str) -> Result<Option<ClientRow>, Back> {
        // rust-api-ok: oauth_client is platform-wide (no store), read like TS's `findOAuthClient`
        let st = self.0.prepare_cached(r#"select "client_id", "secret_hash", "name" from "oauth_client" where "oauth_client"."client_id" = $1"#).await.map_err(dbe)?;
        let row = self.0.query_opt(&st, &[&client_id]).await.map_err(dbe)?;
        Ok(row.map(|r| ClientRow { client_id: r.get(0), secret_hash: r.get(1), name: r.get(2) }))
    }

    async fn insert_client(&mut self, c: &NewClient<'_>) -> Result<(), Back> {
        let sql = format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; oauth_client is platform-wide (TS inserts without a store)
            r#"insert into "oauth_client" ("id", "client_id", "secret_hash", "name", "redirect_uris", "created_at") values ({}, $1, $2, $3, $4, $5)"#,
            crate::procs::writes::NEW_ID_SQL
        );
        let st = self.0.prepare_cached(&sql).await.map_err(dbe)?;
        self.0.execute(&st, &[&c.client_id, &c.secret_hash, &c.name, &c.redirect_uris, &c.created_at]).await.map_err(dbe)?;
        Ok(())
    }

    async fn code_store(&mut self, code_hash: &str) -> Result<Option<Uuid>, Back> {
        // rust-api-ok: SECURITY DEFINER lookup before a store is known (`apiAuthCodeStore`)
        let st = self.0.prepare_cached("select api_auth_code_store($1)::text").await.map_err(dbe)?;
        let row = self.0.query_one(&st, &[&code_hash]).await.map_err(dbe)?;
        let id: Option<String> = row.get(0);
        match id {
            None => Ok(None),
            Some(s) => Uuid::parse_str(&s).map(Some).map_err(|_| "api_auth_code_store: not a uuid".to_string()),
        }
    }

    async fn grant_for_access(&mut self, hash: &str) -> Result<Option<(Uuid, Uuid)>, Back> {
        // rust-api-ok: SECURITY DEFINER lookup before a store is known (`apiGrantForAccess`)
        let st = self.0.prepare_cached("select store_id, grant_id from api_grant_for_access($1)").await.map_err(dbe)?;
        let rows = self.0.query(&st, &[&hash]).await.map_err(dbe)?;
        Ok(rows.first().map(|r| (r.get(0), r.get(1))))
    }

    async fn grant_for_refresh(&mut self, hash: &str) -> Result<Option<(Uuid, Uuid)>, Back> {
        // rust-api-ok: SECURITY DEFINER lookup before a store is known (`apiGrantForRefresh`)
        let st = self.0.prepare_cached("select store_id, grant_id from api_grant_for_refresh($1)").await.map_err(dbe)?;
        let rows = self.0.query(&st, &[&hash]).await.map_err(dbe)?;
        Ok(rows.first().map(|r| (r.get(0), r.get(1))))
    }

    async fn begin(&mut self, store_id: Uuid) -> Result<PgTx<'_>, Back> {
        let tx = self.0.transaction().await.map_err(dbe)?;
        let st = tx.prepare_cached("select set_config('app.store_id', $1, true)").await.map_err(dbe)?;
        tx.query(&st, &[&store_id.to_string()]).await.map_err(dbe)?;
        Ok(PgTx(tx))
    }
}

impl OAuthTx for PgTx<'_> {
    async fn code_for_update(&mut self, code_hash: &str) -> Result<Option<CodeRow>, Back> {
        let st = self
            .0
            .prepare_cached(
                r#"select "id", "client_id", "user_id", "scopes", "redirect_uri", "code_challenge", "expires_at", "used_at" from "api_auth_code" where "api_auth_code"."code_hash" = $1 for update"#,
            )
            .await
            .map_err(dbe)?;
        let row = self.0.query_opt(&st, &[&code_hash]).await.map_err(dbe)?;
        Ok(row.map(|r| CodeRow {
            id: r.get(0),
            client_id: r.get(1),
            user_id: r.get(2),
            scopes: r.get(3),
            redirect_uri: r.get(4),
            code_challenge: r.get(5),
            expires_at: r.get(6),
            used_at: r.get(7),
        }))
    }

    async fn mark_code_used(&mut self, id: Uuid, now: DateTime<Utc>) -> Result<(), Back> {
        let st = self.0.prepare_cached(r#"update "api_auth_code" set "used_at" = $1 where "api_auth_code"."id" = $2"#).await.map_err(dbe)?;
        self.0.execute(&st, &[&now, &id]).await.map_err(dbe)?;
        Ok(())
    }

    async fn insert_grant(&mut self, g: &NewGrant<'_>) -> Result<Uuid, Back> {
        let sql = format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "api_grant" ("id", "store_id", "kind", "name", "client_id", "user_id", "scopes", "hint", "access_hash", "access_expires_at", "refresh_hash", "refresh_expires_at", "created_at") values ({}, $1, 'oauth', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning "id""#,
            crate::procs::writes::NEW_ID_SQL
        );
        let st = self.0.prepare_cached(&sql).await.map_err(dbe)?;
        let row = self
            .0
            .query_one(
                &st,
                &[
                    &g.store_id,
                    &g.name,
                    &g.client_id,
                    &g.user_id,
                    g.scopes,
                    &g.hint,
                    &g.cols.access_hash,
                    &g.cols.access_expires_at,
                    &g.cols.refresh_hash,
                    &g.cols.refresh_expires_at,
                    &g.created_at,
                ],
            )
            .await
            .map_err(dbe)?;
        Ok(row.get(0))
    }

    async fn member_name(&mut self, user_id: &str) -> Result<Option<String>, Back> {
        let st = self.0.prepare_cached(r#"select "name" from "user" where "user"."id" = $1"#).await.map_err(dbe)?;
        Ok(self.0.query_opt(&st, &[&user_id]).await.map_err(dbe)?.map(|r| r.get(0)))
    }

    async fn insert_activity(&mut self, a: &NewActivity<'_>) -> Result<(), Back> {
        let sql = format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "api_activity" ("id", "store_id", "grant_id", "kind", "tool", "summary", "detail", "ai_action_id", "created_at") values ({}, $1, $2, $3, null, $4, $5, null, $6)"#,
            crate::procs::writes::NEW_ID_SQL
        );
        let st = self.0.prepare_cached(&sql).await.map_err(dbe)?;
        self.0.execute(&st, &[&a.store_id, &a.grant_id, &a.kind, &a.summary, &a.detail, &a.at]).await.map_err(dbe)?;
        Ok(())
    }

    async fn grant_for_update(&mut self, id: Uuid, refresh_hash: &str) -> Result<Option<GrantRow>, Back> {
        let st = self
            .0
            .prepare_cached(
                r#"select "client_id", "revoked_at", "refresh_expires_at", "scopes" from "api_grant" where "api_grant"."id" = $1 and "api_grant"."refresh_hash" = $2 for update"#,
            )
            .await
            .map_err(dbe)?;
        let row = self.0.query_opt(&st, &[&id, &refresh_hash]).await.map_err(dbe)?;
        Ok(row.map(|r| GrantRow { client_id: r.get(0), revoked_at: r.get(1), refresh_expires_at: r.get(2), scopes: r.get(3) }))
    }

    async fn rotate(&mut self, id: Uuid, c: &TokenCols) -> Result<(), Back> {
        let st = self
            .0
            .prepare_cached(
                r#"update "api_grant" set "access_hash" = $1, "access_expires_at" = $2, "refresh_hash" = $3, "refresh_expires_at" = $4 where "api_grant"."id" = $5"#,
            )
            .await
            .map_err(dbe)?;
        self.0.execute(&st, &[&c.access_hash, &c.access_expires_at, &c.refresh_hash, &c.refresh_expires_at, &id]).await.map_err(dbe)?;
        Ok(())
    }

    async fn revoke(&mut self, id: Uuid, now: DateTime<Utc>) -> Result<Option<String>, Back> {
        let st = self
            .0
            .prepare_cached(r#"update "api_grant" set "revoked_at" = $1 where ("api_grant"."id" = $2 and "api_grant"."revoked_at" is null) returning "name""#)
            .await
            .map_err(dbe)?;
        Ok(self.0.query_opt(&st, &[&now, &id]).await.map_err(dbe)?.map(|r| r.get(0)))
    }

    async fn commit(self) -> Result<(), Back> {
        self.0.commit().await.map_err(dbe)
    }
}

// ---- the rules ---------------------------------------------------------------------------------

/// What a rule answers: an `OAuthError` (400 with its code), or a hand-back.
#[derive(Debug, PartialEq)]
enum Fail {
    OAuth(&'static str, &'static str),
    Back(Back),
}

impl From<Back> for Fail {
    fn from(b: Back) -> Fail {
        Fail::Back(b)
    }
}

/// The plain tokens of one issue; only ever moved into the response body.
struct Issued {
    access: String,
    refresh: String,
    cols: TokenCols,
}

/// `newTokens(now)`.
fn new_tokens(now: DateTime<Utc>) -> Issued {
    let access = new_secret(ACCESS_PREFIX);
    let refresh = new_secret(REFRESH_PREFIX);
    let cols = TokenCols {
        access_hash: sha_hex(&access),
        access_expires_at: now + Duration::milliseconds(OAUTH_ACCESS_TTL_MS),
        refresh_hash: sha_hex(&refresh),
        refresh_expires_at: now + Duration::milliseconds(OAUTH_REFRESH_TTL_MS),
    };
    Issued { access, refresh, cols }
}

/// `scopeString(scopes)`: `area:access` joined by spaces, in the stored (jsonb) order.
fn scope_string(scopes: &Value) -> Result<String, Back> {
    let Value::Object(m) = scopes else { return Err("grant scopes not an object".into()) };
    let mut parts = Vec::new();
    for (area, access) in m {
        let Value::String(a) = access else { return Err("grant scope value not a string".into()) };
        parts.push(format!("{area}:{a}"));
    }
    Ok(parts.join(" "))
}

/// `areaList(scopes)`: keys with their first `_` as a space, joined by `, `.
fn area_list(scopes: &Value) -> Result<String, Back> {
    let Value::Object(m) = scopes else { return Err("grant scopes not an object".into()) };
    Ok(m.keys().map(|a| a.replacen('_', " ", 1)).collect::<Vec<_>>().join(", "))
}

/// The `TokenResponse` body.
fn token_body(t: &Issued, scope: &str) -> Value {
    json!({
        "access_token": t.access,
        "token_type": "Bearer",
        "expires_in": OAUTH_ACCESS_TTL_MS / 1000,
        "refresh_token": t.refresh,
        "scope": scope,
    })
}

/// `pkceMatches`: the verifier's shape, then base64url(sha256(verifier)) against the challenge.
fn pkce_matches(verifier: &str, challenge: &str) -> bool {
    let shape = (43..=128).contains(&verifier.len()) && verifier.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b));
    if !shape {
        return false;
    }
    let hashed = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    same(hashed.as_bytes(), challenge.as_bytes())
}

/// `clientAuthenticates`: a client with no secret hash is public; otherwise the secret's hash,
/// compared in constant time.
fn client_authenticates(c: &ClientRow, secret: Option<&str>) -> bool {
    match c.secret_hash.as_deref() {
        None | Some("") => true,
        Some(h) => secret.is_some_and(|s| same(sha_hex(s).as_bytes(), h.as_bytes())),
    }
}

fn slice(s: &str, n: usize) -> Result<String, Back> {
    v1::js_slice(s, n).ok_or_else(|| "activity text cut inside a surrogate pair".to_string())
}

/// `exchangeAuthCode`.
async fn exchange<D: OAuthDb>(db: &mut D, code: &str, client_id: &str, redirect_uri: &str, verifier: &str, now: DateTime<Utc>) -> Result<Value, Fail> {
    let code_hash = sha_hex(code);
    let Some(store_id) = db.code_store(&code_hash).await? else { return Err(Fail::OAuth("invalid_grant", "Unknown or expired code")) };
    let Some(client) = db.find_client(client_id).await? else { return Err(Fail::OAuth("invalid_client", "Unknown client")) };
    let mut tx = db.begin(store_id).await?;
    let row = tx.code_for_update(&code_hash).await?;
    let Some(row) = row.filter(|r| r.used_at.is_none() && r.expires_at.timestamp_millis() > now.timestamp_millis()) else {
        return Err(Fail::OAuth("invalid_grant", "Unknown or expired code"));
    };
    if row.client_id != client_id || row.redirect_uri != redirect_uri {
        return Err(Fail::OAuth("invalid_grant", "The code was issued to another client"));
    }
    if !pkce_matches(verifier, &row.code_challenge) {
        return Err(Fail::OAuth("invalid_grant", "PKCE check failed"));
    }
    let scope = scope_string(&row.scopes)?;
    let areas = area_list(&row.scopes)?;
    tx.mark_code_used(row.id, now).await?;
    let t = new_tokens(now);
    let hint = hint_of(&t.access);
    let grant_id = tx
        .insert_grant(&NewGrant {
            store_id,
            name: &client.name,
            client_id: &client.client_id,
            user_id: &row.user_id,
            scopes: &row.scopes,
            hint: &hint,
            cols: &t.cols,
            created_at: now,
        })
        .await?;
    let member = tx.member_name(&row.user_id).await?.unwrap_or_else(|| "Someone".into());
    let summary = slice(&format!("{} connected", client.name), 300)?;
    let detail = slice(&format!("{member} signed in · can use {areas}"), 500)?;
    tx.insert_activity(&NewActivity { store_id, grant_id, kind: "connected", summary: &summary, detail: Some(&detail), at: now }).await?;
    tx.commit().await?;
    Ok(token_body(&t, &scope))
}

/// `refreshOAuthToken`: both tokens rotate; the old refresh token stops working.
async fn refresh<D: OAuthDb>(db: &mut D, refresh_token: &str, client_id: &str, now: DateTime<Utc>) -> Result<Value, Fail> {
    let hash = sha_hex(refresh_token);
    let Some((store_id, grant_id)) = db.grant_for_refresh(&hash).await? else { return Err(Fail::OAuth("invalid_grant", "Unknown refresh token")) };
    let mut tx = db.begin(store_id).await?;
    let row = tx.grant_for_update(grant_id, &hash).await?;
    let Some(row) = row.filter(|r| r.revoked_at.is_none() && r.client_id.as_deref() == Some(client_id)) else {
        return Err(Fail::OAuth("invalid_grant", "Unknown refresh token"));
    };
    if row.refresh_expires_at.is_none_or(|t| t.timestamp_millis() <= now.timestamp_millis()) {
        return Err(Fail::OAuth("invalid_grant", "The sign-in lapsed; connect again"));
    }
    let scope = scope_string(&row.scopes)?;
    let t = new_tokens(now);
    tx.rotate(grant_id, &t.cols).await?;
    tx.commit().await?;
    Ok(token_body(&t, &scope))
}

/// `revokeOAuthToken`: unknown tokens are not an error.
async fn revoke<D: OAuthDb>(db: &mut D, token: &str, now: DateTime<Utc>) -> Result<(), Back> {
    let hash = sha_hex(token);
    let found = match db.grant_for_access(&hash).await? {
        Some(f) => Some(f),
        None => db.grant_for_refresh(&hash).await?,
    };
    let Some((store_id, grant_id)) = found else { return Ok(()) };
    let mut tx = db.begin(store_id).await?;
    if let Some(name) = tx.revoke(grant_id, now).await? {
        let summary = slice(&format!("{name} signed out"), 300)?;
        tx.insert_activity(&NewActivity { store_id, grant_id, kind: "revoked", summary: &summary, detail: None, at: now }).await?;
    }
    tx.commit().await
}

/// What the token endpoint answers, before any response is built.
#[derive(PartialEq)]
enum TokenOut {
    Ok(Value),
    Fail(&'static str, &'static str, u16),
    Back(Back),
}

/// Never prints the tokens of an `Ok`.
impl std::fmt::Debug for TokenOut {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TokenOut::Ok(_) => f.write_str("Ok(<tokens>)"),
            TokenOut::Fail(c, m, s) => write!(f, "Fail({c}, {m}, {s})"),
            TokenOut::Back(b) => write!(f, "Back({b})"),
        }
    }
}

/// `handleToken` after the body and headers were read.
async fn token<D: OAuthDb>(db: &mut D, form: &HashMap<String, String>, basic: Option<(String, String)>, now: DateTime<Utc>) -> TokenOut {
    let f = |k: &str| form.get(k).map(String::as_str);
    let (client_id, secret) = match &basic {
        Some((id, s)) => (id.as_str(), Some(s.as_str())),
        None => (f("client_id").unwrap_or(""), f("client_secret")),
    };
    let client = if client_id.is_empty() {
        None
    } else {
        match db.find_client(client_id).await {
            Ok(c) => c,
            Err(b) => return TokenOut::Back(b),
        }
    };
    if !client.as_ref().is_some_and(|c| client_authenticates(c, secret)) {
        return TokenOut::Fail("invalid_client", "Unknown client or wrong secret", 401);
    }
    let nonempty = |k: &str| f(k).filter(|v| !v.is_empty());
    let out = match f("grant_type") {
        Some("authorization_code") => {
            let (Some(code), Some(redirect), Some(verifier)) = (nonempty("code"), nonempty("redirect_uri"), nonempty("code_verifier")) else {
                return TokenOut::Fail("invalid_request", "code, redirect_uri and code_verifier are required", 400);
            };
            exchange(db, code, client_id, redirect, verifier, now).await
        }
        Some("refresh_token") => {
            let Some(rt) = nonempty("refresh_token") else { return TokenOut::Fail("invalid_request", "refresh_token is required", 400) };
            refresh(db, rt, client_id, now).await
        }
        _ => return TokenOut::Fail("unsupported_grant_type", "Use authorization_code or refresh_token", 400),
    };
    match out {
        Ok(v) => TokenOut::Ok(v),
        Err(Fail::OAuth(code, msg)) => TokenOut::Fail(code, msg, 400),
        Err(Fail::Back(b)) => TokenOut::Back(b),
    }
}

// ---- registration ------------------------------------------------------------------------------

/// What `handleRegister` answers for a body, before the rate limit (which TS checks first: a
/// certain answer here is sent only after the limit passed).
#[derive(Debug, PartialEq)]
enum RegOut {
    /// `request.json()` threw.
    NotJson,
    /// A `ZodError`: (`invalid_redirect_uri` | `invalid_client_metadata`, joined messages).
    Invalid(&'static str, String),
    Valid { name: String, uris: Vec<String>, method: &'static str },
}

/// zod's `parsedType` for a JSON value.
fn type_name(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn invalid_type(expected: &str, got: Option<&Value>) -> String {
    format!("Invalid input: expected {expected}, received {}", got.map(type_name).unwrap_or("undefined"))
}

/// zod (this repo's build) measures strings in code points.
fn too_big_string(s: &str, max: usize) -> Option<String> {
    (s.chars().count() > max).then(|| format!("Too big: expected string to have <={max} characters"))
}

/// `isAllowedRedirectUri`; Err when the `url` crate's reading might differ from JS `new URL`.
fn allowed_redirect_uri(uri: &str) -> Result<bool, Back> {
    // No scheme at all: JS `new URL` throws whatever else the text holds.
    if !uri.contains(':') {
        return Ok(false);
    }
    if !uri.bytes().all(|b| (0x21..0x7f).contains(&b)) {
        return Err("a redirect URI with spaces or non-ASCII (JS URL decides)".into());
    }
    let url = match url::Url::parse(uri) {
        Ok(u) => u,
        Err(_) => return Err("a redirect URI the url crate cannot parse (JS URL decides)".into()),
    };
    if url.fragment().is_some_and(|f| !f.is_empty()) {
        return Ok(false);
    }
    let scheme = url.scheme().to_ascii_lowercase();
    Ok(match scheme.as_str() {
        "https" => true,
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        "javascript" | "data" | "file" | "vbscript" | "blob" | "about" | "ftp" | "ws" | "wss" => false,
        s => {
            let b = s.as_bytes();
            !b.is_empty() && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"+.-".contains(c))
        }
    })
}

/// An optional `z.array(z.string())`: its element issues.
fn string_array(v: Option<&Value>, issues: &mut Vec<String>) {
    match v {
        None => {}
        Some(Value::Array(a)) => {
            for x in a {
                if !x.is_string() {
                    issues.push(invalid_type("string", Some(x)));
                }
            }
        }
        Some(other) => issues.push(invalid_type("array", Some(other))),
    }
}

const METHODS: [&str; 3] = ["none", "client_secret_post", "client_secret_basic"];

/// `request.json()` + `OAuthRegisterSchema.parse` (zod 4 as built in this repo: array sizes over
/// the cap stop before the elements; string lengths in code points; the refine runs only when no
/// element failed its type).
fn decide_register(body: &[u8]) -> Result<RegOut, Back> {
    let text = std::str::from_utf8(body).map_err(|_| "body is not UTF-8".to_string())?;
    if text.starts_with('\u{feff}') {
        return Err("body starts with a BOM".into());
    }
    if text.trim_matches([' ', '\t', '\n', '\r']).is_empty() {
        return Ok(RegOut::NotJson);
    }
    let v: Value = serde_json::from_str(text).map_err(|_| "body serde cannot read (JSON.parse may)".to_string())?;
    let Value::Object(o) = &v else {
        return Ok(RegOut::Invalid("invalid_client_metadata", invalid_type("object", Some(&v))));
    };
    // (message, is it on redirect_uris)
    let mut issues: Vec<(String, bool)> = Vec::new();
    let mut name: Option<String> = None;
    match o.get("client_name") {
        None => {}
        Some(Value::String(s)) => {
            let t = js_trim(s).to_string();
            if let Some(m) = too_big_string(&t, 120) {
                issues.push((m, false));
            }
            name = Some(t);
        }
        Some(other) => issues.push((invalid_type("string", Some(other)), false)),
    }
    let mut uris: Vec<String> = Vec::new();
    match o.get("redirect_uris") {
        Some(Value::Array(a)) if a.len() > 10 => issues.push(("Too big: expected array to have <=10 items".into(), true)),
        Some(Value::Array(a)) => {
            let mut typed = true;
            for x in a {
                match x {
                    Value::String(s) => {
                        if let Some(m) = too_big_string(s, 2000) {
                            issues.push((m, true));
                        }
                        uris.push(s.clone());
                    }
                    other => {
                        typed = false;
                        issues.push((invalid_type("string", Some(other)), true));
                    }
                }
            }
            if a.is_empty() {
                issues.push(("Too small: expected array to have >=1 items".into(), true));
            }
            if typed {
                let mut all = true;
                for u in &uris {
                    if !allowed_redirect_uri(u)? {
                        all = false;
                    }
                }
                if !all {
                    issues.push(("A redirect URI is not allowed".into(), true));
                }
            }
        }
        other => issues.push((invalid_type("array", other), true)),
    }
    let method = match o.get("token_endpoint_auth_method") {
        None => "none",
        Some(Value::String(s)) if METHODS.contains(&s.as_str()) => METHODS.iter().copied().find(|m| m == s).unwrap_or("none"),
        Some(_) => {
            issues.push((r#"Invalid option: expected one of "none"|"client_secret_post"|"client_secret_basic""#.into(), false));
            "none"
        }
    };
    let mut rest = Vec::new();
    string_array(o.get("grant_types"), &mut rest);
    string_array(o.get("response_types"), &mut rest);
    issues.extend(rest.into_iter().map(|m| (m, false)));
    if !issues.is_empty() {
        let code = if issues.iter().any(|(_, r)| *r) { "invalid_redirect_uri" } else { "invalid_client_metadata" };
        return Ok(RegOut::Invalid(code, issues.into_iter().map(|(m, _)| m).collect::<Vec<_>>().join(". ")));
    }
    // `req.client_name?.trim() || 'AI client'`
    let name = name.filter(|n| !n.is_empty()).unwrap_or_else(|| "AI client".into());
    Ok(RegOut::Valid { name, uris, method })
}

/// `registerOAuthClient` after the parse: the row, then the RFC 7591 answer (secret shown once).
async fn register<D: OAuthDb>(db: &mut D, name: &str, uris: &[String], method: &'static str, now: DateTime<Utc>) -> Result<Value, Back> {
    let client_id = new_secret(CLIENT_PREFIX);
    let secret = (method != "none").then(|| new_secret(CLIENT_SECRET_PREFIX));
    let secret_hash = secret.as_deref().map(sha_hex);
    db.insert_client(&NewClient { client_id: &client_id, secret_hash: secret_hash.as_deref(), name, redirect_uris: uris, created_at: now }).await?;
    let mut m = Map::new();
    m.insert("client_id".into(), json!(client_id));
    if let Some(s) = secret {
        m.insert("client_secret".into(), json!(s));
    }
    m.insert("client_name".into(), json!(name));
    m.insert("redirect_uris".into(), json!(uris));
    m.insert("token_endpoint_auth_method".into(), json!(method));
    m.insert("grant_types".into(), json!(["authorization_code", "refresh_token"]));
    m.insert("response_types".into(), json!(["code"]));
    m.insert("client_id_issued_at".into(), json!(now.timestamp_millis().div_euclid(1000)));
    Ok(Value::Object(m))
}

// ---- the routes --------------------------------------------------------------------------------

async fn pg(st: &AppState) -> Result<PgDb, Back> {
    st.pool.get().await.map(PgDb).map_err(|e| format!("pool: {e}"))
}

/// `/api/oauth/register`, every method.
pub async fn register_route(State(st): State<Arc<AppState>>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    if !on() {
        return super::off_switch(SWITCH);
    }
    if let Some(r) = preflight(&method) {
        return r;
    }
    if body.len() > BODY_MAX {
        return back("body too large");
    }
    if !plain_headers(&headers, &["x-forwarded-for", "x-real-ip"]) {
        return back("an address header that is not plain ASCII");
    }
    let outcome = match decide_register(&body) {
        Ok(o) => o,
        Err(why) => return back(&why),
    };
    let Some(redis) = st.redis.as_ref() else { return back("no REDIS_URL on api-rs (the rate limit is TS's)") };
    let now = v1::now_ms();
    let key = format!("ratelimit:oauth-register:{}", v1::client_ip(&headers).unwrap_or_else(|| "unknown".into()));
    let hit = match v1::rate_hit_rule(redis, &key, now.timestamp_millis(), REGISTER_LIMIT, REGISTER_WINDOW_MS).await {
        Ok(h) => h,
        Err(why) => return back(&why),
    };
    if !hit.ok {
        return oauth_fail("slow_down", "Too many registrations. Try again later.", 429);
    }
    let r = match outcome {
        RegOut::NotJson => oauth_fail("invalid_client_metadata", "The body must be JSON", 400),
        RegOut::Invalid(code, msg) => oauth_fail(code, &msg, 400),
        RegOut::Valid { name, uris, method } => {
            let done = match pg(&st).await {
                Ok(mut db) => register(&mut db, &name, &uris, method, now).await,
                Err(e) => Err(e),
            };
            match done {
                Ok(v) => json_resp(201, &v),
                Err(why) => {
                    v1::unhit(redis, &key, &hit.member).await;
                    return back(&why);
                }
            }
        }
    };
    println!("oauth register {}", r.status().as_u16());
    r
}

/// `/api/oauth/token`, every method.
pub async fn token_route(State(st): State<Arc<AppState>>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    if !on() {
        return super::off_switch(SWITCH);
    }
    if let Some(r) = preflight(&method) {
        return r;
    }
    if body.len() > BODY_MAX {
        return back("body too large");
    }
    if !plain_headers(&headers, &["authorization", "content-type"]) {
        return back("a header TS reads is not plain ASCII");
    }
    let form = match form_of(&headers, &body) {
        Ok(f) => f,
        Err(why) => return back(&why),
    };
    let basic = match basic_credentials(super::header(&headers, "authorization").as_deref()) {
        Ok(b) => b,
        Err(why) => return back(&why),
    };
    let mut db = match pg(&st).await {
        Ok(d) => d,
        Err(why) => return back(&why),
    };
    let out = token(&mut db, &form, basic, v1::now_ms()).await;
    let r = match out {
        TokenOut::Ok(v) => json_resp(200, &v),
        TokenOut::Fail(code, msg, status) => oauth_fail(code, msg, status),
        TokenOut::Back(why) => return back(&why),
    };
    println!("oauth token {}", r.status().as_u16());
    r
}

/// `/api/oauth/revoke`, every method.
pub async fn revoke_route(State(st): State<Arc<AppState>>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    if !on() {
        return super::off_switch(SWITCH);
    }
    if let Some(r) = preflight(&method) {
        return r;
    }
    if body.len() > BODY_MAX {
        return back("body too large");
    }
    if !plain_headers(&headers, &["content-type"]) {
        return back("a header TS reads is not plain ASCII");
    }
    let form = match form_of(&headers, &body) {
        Ok(f) => f,
        Err(why) => return back(&why),
    };
    if let Some(t) = form.get("token").filter(|t| !t.is_empty()) {
        let done = match pg(&st).await {
            Ok(mut db) => revoke(&mut db, t, v1::now_ms()).await,
            Err(e) => Err(e),
        };
        if let Err(why) = done {
            return back(&why);
        }
    }
    println!("oauth revoke 200");
    with_cors(200, None)
}

// ---- tests -------------------------------------------------------------------------------------

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// An in-memory stand-in for the tables; a transaction works on a copy and replaces the
    /// original only on commit (a dropped transaction leaves nothing, like a rollback).
    #[derive(Clone, Default)]
    pub struct Fake {
        pub clients: Vec<ClientRow>,
        /// (store, code hash, row)
        pub codes: Vec<(Uuid, String, CodeRow)>,
        /// (store, id, access hash, refresh hash, row, name)
        pub grants: Vec<(Uuid, Uuid, String, Option<String>, GrantRow, String)>,
        /// (grant, kind, summary, detail)
        pub activity: Vec<(Uuid, String, String, Option<String>)>,
        pub users: Vec<(String, String)>,
        pub fail_db: bool,
    }

    pub struct FakeTx<'a> {
        db: &'a mut Fake,
        work: Fake,
        store: Uuid,
    }

    impl OAuthDb for Fake {
        type Tx<'a> = FakeTx<'a>;
        async fn find_client(&mut self, id: &str) -> Result<Option<ClientRow>, Back> {
            if self.fail_db {
                return Err("db: down".into());
            }
            Ok(self.clients.iter().find(|c| c.client_id == id).cloned())
        }
        async fn insert_client(&mut self, c: &NewClient<'_>) -> Result<(), Back> {
            self.clients.push(ClientRow { client_id: c.client_id.into(), secret_hash: c.secret_hash.map(str::to_string), name: c.name.into() });
            Ok(())
        }
        async fn code_store(&mut self, h: &str) -> Result<Option<Uuid>, Back> {
            Ok(self.codes.iter().find(|c| c.1 == h).map(|c| c.0))
        }
        async fn grant_for_access(&mut self, h: &str) -> Result<Option<(Uuid, Uuid)>, Back> {
            Ok(self.grants.iter().find(|g| g.2 == h && g.4.revoked_at.is_none()).map(|g| (g.0, g.1)))
        }
        async fn grant_for_refresh(&mut self, h: &str) -> Result<Option<(Uuid, Uuid)>, Back> {
            Ok(self.grants.iter().find(|g| g.3.as_deref() == Some(h) && g.4.revoked_at.is_none()).map(|g| (g.0, g.1)))
        }
        async fn begin(&mut self, store: Uuid) -> Result<FakeTx<'_>, Back> {
            let work = self.clone();
            Ok(FakeTx { db: self, work, store })
        }
    }

    impl OAuthTx for FakeTx<'_> {
        async fn code_for_update(&mut self, h: &str) -> Result<Option<CodeRow>, Back> {
            // RLS: only this store's rows.
            Ok(self.work.codes.iter().find(|c| c.1 == h && c.0 == self.store).map(|c| c.2.clone()))
        }
        async fn mark_code_used(&mut self, id: Uuid, now: DateTime<Utc>) -> Result<(), Back> {
            for c in &mut self.work.codes {
                if c.2.id == id {
                    c.2.used_at = Some(now);
                }
            }
            Ok(())
        }
        async fn insert_grant(&mut self, g: &NewGrant<'_>) -> Result<Uuid, Back> {
            let id = uid();
            let row = GrantRow { client_id: Some(g.client_id.into()), revoked_at: None, refresh_expires_at: Some(g.cols.refresh_expires_at), scopes: g.scopes.clone() };
            self.work.grants.push((g.store_id, id, g.cols.access_hash.clone(), Some(g.cols.refresh_hash.clone()), row, g.name.into()));
            Ok(id)
        }
        async fn member_name(&mut self, u: &str) -> Result<Option<String>, Back> {
            Ok(self.work.users.iter().find(|x| x.0 == u).map(|x| x.1.clone()))
        }
        async fn insert_activity(&mut self, a: &NewActivity<'_>) -> Result<(), Back> {
            self.work.activity.push((a.grant_id, a.kind.into(), a.summary.into(), a.detail.map(str::to_string)));
            Ok(())
        }
        async fn grant_for_update(&mut self, id: Uuid, h: &str) -> Result<Option<GrantRow>, Back> {
            Ok(self.work.grants.iter().find(|g| g.1 == id && g.0 == self.store && g.3.as_deref() == Some(h)).map(|g| g.4.clone()))
        }
        async fn rotate(&mut self, id: Uuid, c: &TokenCols) -> Result<(), Back> {
            for g in &mut self.work.grants {
                if g.1 == id {
                    g.2 = c.access_hash.clone();
                    g.3 = Some(c.refresh_hash.clone());
                    g.4.refresh_expires_at = Some(c.refresh_expires_at);
                }
            }
            Ok(())
        }
        async fn revoke(&mut self, id: Uuid, now: DateTime<Utc>) -> Result<Option<String>, Back> {
            for g in &mut self.work.grants {
                if g.1 == id && g.4.revoked_at.is_none() && g.0 == self.store {
                    g.4.revoked_at = Some(now);
                    return Ok(Some(g.5.clone()));
                }
            }
            Ok(None)
        }
        async fn commit(self) -> Result<(), Back> {
            *self.db = self.work;
            Ok(())
        }
    }

    /// A random id (the crate has no `v4` feature).
    pub fn uid() -> Uuid {
        use aes_gcm::aead::rand_core::RngCore;
        let mut b = [0u8; 16];
        aes_gcm::aead::OsRng.fill_bytes(&mut b);
        Uuid::from_bytes(b)
    }

    const VERIFIER: &str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

    fn challenge(v: &str) -> String {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes()))
    }

    fn t0() -> DateTime<Utc> {
        DateTime::from_timestamp_millis(1_800_000_000_000).unwrap()
    }

    /// A store with one public client, one confidential one, and a fresh code for the public one.
    fn world(code: &str) -> (Fake, Uuid) {
        let store = uid();
        let mut f = Fake::default();
        f.clients.push(ClientRow { client_id: "kmcl_pub".into(), secret_hash: None, name: "Claude".into() });
        f.clients.push(ClientRow { client_id: "kmcl_conf".into(), secret_hash: Some(sha_hex("kmcs_right")), name: "Cursor".into() });
        f.users.push(("u1".into(), "Asha".into()));
        let row = CodeRow {
            id: uid(),
            client_id: "kmcl_pub".into(),
            user_id: "u1".into(),
            scopes: serde_json::from_str(r#"{"orders":"read","online_store":"write"}"#).unwrap(),
            redirect_uri: "https://claude.ai/cb".into(),
            code_challenge: challenge(VERIFIER),
            expires_at: t0() + Duration::minutes(5),
            used_at: None,
        };
        f.codes.push((store, sha_hex(code), row));
        (f, store)
    }

    fn form(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn code_form(code: &str, verifier: &str) -> HashMap<String, String> {
        form(&[("grant_type", "authorization_code"), ("client_id", "kmcl_pub"), ("code", code), ("redirect_uri", "https://claude.ai/cb"), ("code_verifier", verifier)])
    }

    fn ok_body(o: TokenOut) -> Value {
        match o {
            TokenOut::Ok(v) => v,
            other => panic!("expected tokens, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn code_exchange_good_flow_then_reuse_refused() {
        let (mut db, store) = world("kmz_one");
        let v = ok_body(token(&mut db, &code_form("kmz_one", VERIFIER), None, t0()).await);
        let keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["access_token", "token_type", "expires_in", "refresh_token", "scope"]);
        assert_eq!(v["token_type"], "Bearer");
        assert_eq!(v["expires_in"], 3600);
        assert_eq!(v["scope"], "orders:read online_store:write");
        let access = v["access_token"].as_str().unwrap();
        // What `v1::authenticate` reads: the `kmo_` prefix and the SHA-256 hex of the whole token.
        assert!(access.starts_with("kmo_") && access.len() == 4 + 32);
        assert!(v["refresh_token"].as_str().unwrap().starts_with("kmr_"));
        let g = &db.grants[0];
        assert_eq!((g.0, g.2.as_str()), (store, sha_hex(access).as_str()));
        assert_eq!(g.5, "Claude");
        assert!(db.codes[0].2.used_at.is_some());
        assert_eq!(db.activity.len(), 1);
        assert_eq!(db.activity[0].2, "Claude connected");
        assert_eq!(db.activity[0].3.as_deref(), Some("Asha signed in · can use orders, online store"));
        // The same code again: refused, nothing more written.
        let again = token(&mut db, &code_form("kmz_one", VERIFIER), None, t0()).await;
        assert_eq!(again, TokenOut::Fail("invalid_grant", "Unknown or expired code", 400));
        assert_eq!(db.grants.len(), 1);
    }

    #[tokio::test]
    async fn wrong_verifier_expired_code_other_client_refused_and_nothing_written() {
        let (mut db, _) = world("kmz_two");
        let wrong = "x".repeat(43);
        assert_eq!(token(&mut db, &code_form("kmz_two", &wrong), None, t0()).await, TokenOut::Fail("invalid_grant", "PKCE check failed", 400));
        // A verifier outside RFC 7636's alphabet/length never matches.
        assert_eq!(token(&mut db, &code_form("kmz_two", "short"), None, t0()).await, TokenOut::Fail("invalid_grant", "PKCE check failed", 400));
        assert!(db.codes[0].2.used_at.is_none() && db.grants.is_empty() && db.activity.is_empty());
        // Another registered redirect address: "issued to another client".
        let mut f = code_form("kmz_two", VERIFIER);
        f.insert("redirect_uri".into(), "https://evil.example/cb".into());
        assert_eq!(token(&mut db, &f, None, t0()).await, TokenOut::Fail("invalid_grant", "The code was issued to another client", 400));
        // The confidential client presenting the public client's code.
        let mut f = code_form("kmz_two", VERIFIER);
        f.insert("client_id".into(), "kmcl_conf".into());
        f.insert("client_secret".into(), "kmcs_right".into());
        assert_eq!(token(&mut db, &f, None, t0()).await, TokenOut::Fail("invalid_grant", "The code was issued to another client", 400));
        // Expired: exactly at expiry counts as expired (`<=`).
        let later = t0() + Duration::minutes(5);
        assert_eq!(token(&mut db, &code_form("kmz_two", VERIFIER), None, later).await, TokenOut::Fail("invalid_grant", "Unknown or expired code", 400));
        assert!(db.grants.is_empty());
        // Unknown code.
        assert_eq!(token(&mut db, &code_form("kmz_nope", VERIFIER), None, t0()).await, TokenOut::Fail("invalid_grant", "Unknown or expired code", 400));
    }

    #[tokio::test]
    async fn client_authentication() {
        let (mut db, _) = world("kmz_3");
        let refresh_form = |id: &str, secret: Option<&str>| {
            let mut f = form(&[("grant_type", "refresh_token"), ("refresh_token", "kmr_x"), ("client_id", id)]);
            if let Some(s) = secret {
                f.insert("client_secret".into(), s.into());
            }
            f
        };
        let bad = TokenOut::Fail("invalid_client", "Unknown client or wrong secret", 401);
        assert_eq!(token(&mut db, &refresh_form("kmcl_conf", Some("kmcs_wrong")), None, t0()).await, bad);
        assert_eq!(token(&mut db, &refresh_form("kmcl_conf", None), None, t0()).await, bad);
        assert_eq!(token(&mut db, &refresh_form("kmcl_conf", Some("")), None, t0()).await, bad);
        assert_eq!(token(&mut db, &refresh_form("kmcl_unknown", None), None, t0()).await, bad);
        assert_eq!(token(&mut db, &form(&[("grant_type", "refresh_token")]), None, t0()).await, bad);
        // Right secret: on to the grant (an unknown refresh token here).
        let unknown = TokenOut::Fail("invalid_grant", "Unknown refresh token", 400);
        assert_eq!(token(&mut db, &refresh_form("kmcl_conf", Some("kmcs_right")), None, t0()).await, unknown);
        // Basic credentials win over the form's.
        let basic = Some(("kmcl_conf".to_string(), "kmcs_right".to_string()));
        assert_eq!(token(&mut db, &refresh_form("kmcl_unknown", Some("nope")), basic, t0()).await, unknown);
        let basic_empty_id = Some((String::new(), "kmcs_right".to_string()));
        assert_eq!(token(&mut db, &refresh_form("kmcl_conf", Some("kmcs_right")), basic_empty_id, t0()).await, bad);
        // A public client ignores any secret.
        assert_eq!(token(&mut db, &refresh_form("kmcl_pub", Some("anything")), None, t0()).await, unknown);
        // Missing fields and grant types.
        let mut f = code_form("kmz_3", VERIFIER);
        f.remove("code_verifier");
        assert_eq!(token(&mut db, &f, None, t0()).await, TokenOut::Fail("invalid_request", "code, redirect_uri and code_verifier are required", 400));
        let mut f = code_form("kmz_3", VERIFIER);
        f.insert("code".into(), String::new());
        assert_eq!(token(&mut db, &f, None, t0()).await, TokenOut::Fail("invalid_request", "code, redirect_uri and code_verifier are required", 400));
        assert_eq!(
            token(&mut db, &form(&[("grant_type", "refresh_token"), ("client_id", "kmcl_pub")]), None, t0()).await,
            TokenOut::Fail("invalid_request", "refresh_token is required", 400)
        );
        assert_eq!(
            token(&mut db, &form(&[("grant_type", "client_credentials"), ("client_id", "kmcl_pub")]), None, t0()).await,
            TokenOut::Fail("unsupported_grant_type", "Use authorization_code or refresh_token", 400)
        );
        // A database failure hands back.
        db.fail_db = true;
        assert!(matches!(token(&mut db, &refresh_form("kmcl_pub", None), None, t0()).await, TokenOut::Back(_)));
    }

    #[tokio::test]
    async fn refresh_rotates_and_replay_is_refused() {
        let (mut db, _) = world("kmz_r");
        let first = ok_body(token(&mut db, &code_form("kmz_r", VERIFIER), None, t0()).await);
        let old_refresh = first["refresh_token"].as_str().unwrap().to_string();
        let rf = |rt: &str| form(&[("grant_type", "refresh_token"), ("client_id", "kmcl_pub"), ("refresh_token", rt)]);
        let second = ok_body(token(&mut db, &rf(&old_refresh), None, t0() + Duration::minutes(10)).await);
        assert_ne!(second["access_token"], first["access_token"]);
        assert_eq!(second["scope"], "orders:read online_store:write");
        assert_eq!(db.grants[0].2, sha_hex(second["access_token"].as_str().unwrap()));
        // The old refresh token is dead.
        assert_eq!(token(&mut db, &rf(&old_refresh), None, t0()).await, TokenOut::Fail("invalid_grant", "Unknown refresh token", 400));
        // Another client cannot use it.
        let new_refresh = second["refresh_token"].as_str().unwrap();
        let mut f = rf(new_refresh);
        f.insert("client_id".into(), "kmcl_conf".into());
        f.insert("client_secret".into(), "kmcs_right".into());
        assert_eq!(token(&mut db, &f, None, t0()).await, TokenOut::Fail("invalid_grant", "Unknown refresh token", 400));
        // Lapsed sign-in.
        let lapsed = t0() + Duration::days(31);
        assert_eq!(token(&mut db, &rf(new_refresh), None, lapsed).await, TokenOut::Fail("invalid_grant", "The sign-in lapsed; connect again", 400));
    }

    #[tokio::test]
    async fn revoked_token_stops_refresh_and_revoke_is_quiet() {
        let (mut db, _) = world("kmz_v");
        let t = ok_body(token(&mut db, &code_form("kmz_v", VERIFIER), None, t0()).await);
        // Revoke by access token: one "signed out" row.
        revoke(&mut db, t["access_token"].as_str().unwrap(), t0()).await.unwrap();
        assert!(db.grants[0].4.revoked_at.is_some());
        assert_eq!(db.activity.last().unwrap().1, "revoked");
        assert_eq!(db.activity.last().unwrap().2, "Claude signed out");
        let rows = db.activity.len();
        // Again, by refresh token, and an unknown token: no error, nothing written.
        revoke(&mut db, t["refresh_token"].as_str().unwrap(), t0()).await.unwrap();
        revoke(&mut db, "kmo_unknown", t0()).await.unwrap();
        assert_eq!(db.activity.len(), rows);
        let rf = form(&[("grant_type", "refresh_token"), ("client_id", "kmcl_pub"), ("refresh_token", t["refresh_token"].as_str().unwrap())]);
        assert_eq!(token(&mut db, &rf, None, t0()).await, TokenOut::Fail("invalid_grant", "Unknown refresh token", 400));
    }

    #[test]
    fn basic_credentials_like_the_ts_regex() {
        let enc = |s: &str| format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(s));
        assert_eq!(basic_credentials(Some(&enc("kmcl_a:kmcs_b"))).unwrap(), Some(("kmcl_a".into(), "kmcs_b".into())));
        assert_eq!(basic_credentials(Some(&enc("a%3Ab:c%20d:e"))).unwrap(), Some(("a:b".into(), "c d:e".into())));
        assert_eq!(basic_credentials(Some(&enc(":s"))).unwrap(), Some((String::new(), "s".into())));
        assert_eq!(basic_credentials(Some(&enc("nocolon"))).unwrap(), None);
        assert_eq!(basic_credentials(Some("basic\tYTpi")).unwrap(), Some(("a".into(), "b".into())));
        assert_eq!(basic_credentials(Some("Bearer YTpi")).unwrap(), None);
        assert_eq!(basic_credentials(Some("Basic YTpi extra")).unwrap(), None);
        assert_eq!(basic_credentials(Some("Basic")).unwrap(), None);
        assert_eq!(basic_credentials(None).unwrap(), None);
        // What Node might read differently: hand back.
        assert!(basic_credentials(Some("Basic Y!Tpi")).is_err());
        assert!(basic_credentials(Some(&enc("a%zz:b"))).is_err());
        assert!(basic_credentials(Some(&enc("a:%FF"))).is_err());
    }

    #[test]
    fn form_like_form_of() {
        let h = |ct: &str| {
            let mut m = HeaderMap::new();
            m.insert("content-type", HeaderValue::from_str(ct).unwrap());
            m
        };
        let f = form_of(&h("application/x-www-form-urlencoded"), b"grant_type=refresh_token&a=1&a=2&b=x+y%2Bz").unwrap();
        assert_eq!(f["grant_type"], "refresh_token");
        assert_eq!(f["a"], "2");
        assert_eq!(f["b"], "x y+z");
        assert_eq!(form_of(&HeaderMap::new(), b"?token=t").unwrap()["token"], "t");
        let j = form_of(&h("application/json; charset=utf-8"), br#"{"token":"t","n":1,"o":{}}"#).unwrap();
        assert_eq!(j.len(), 1);
        assert_eq!(j["token"], "t");
        assert!(form_of(&h("application/json"), b"").unwrap().is_empty());
        assert!(form_of(&h("application/json"), b"[\"x\"]").unwrap().is_empty());
        assert!(form_of(&h("application/json"), b"null").is_err());
        assert!(form_of(&h("application/json"), b"{bad").is_err());
        // Case matters in `includes`: read as a form, like TS.
        assert!(form_of(&h("Application/JSON"), br#"{"token":"t"}"#).unwrap().get("token").is_none());
        assert!(form_of(&HeaderMap::new(), &[0xff, 0xfe]).is_err());
    }

    fn reg(body: &str) -> RegOut {
        decide_register(body.as_bytes()).unwrap()
    }

    fn inv(code: &'static str, msg: &str) -> RegOut {
        RegOut::Invalid(code, msg.to_string())
    }

    /// Expected texts from running the same schema under the repo's zod (bun, 3 Jan 2027).
    #[test]
    fn register_zod_messages_byte_for_byte() {
        let m = "invalid_client_metadata";
        let r = "invalid_redirect_uri";
        assert_eq!(reg("null"), inv(m, "Invalid input: expected object, received null"));
        assert_eq!(reg("5"), inv(m, "Invalid input: expected object, received number"));
        assert_eq!(reg("[]"), inv(m, "Invalid input: expected object, received array"));
        assert_eq!(reg("{}"), inv(r, "Invalid input: expected array, received undefined"));
        assert_eq!(reg(r#"{"redirect_uris":null}"#), inv(r, "Invalid input: expected array, received null"));
        assert_eq!(reg(r#"{"redirect_uris":[]}"#), inv(r, "Too small: expected array to have >=1 items"));
        assert_eq!(reg(r#"{"redirect_uris":["http://evil.com/cb"]}"#), inv(r, "A redirect URI is not allowed"));
        assert_eq!(reg(r#"{"redirect_uris":[1,"https://a"]}"#), inv(r, "Invalid input: expected string, received number"));
        assert_eq!(reg(r#"{"redirect_uris":[1,"http://evil"]}"#), inv(r, "Invalid input: expected string, received number"));
        let eleven = format!(r#"{{"redirect_uris":[1{}]}}"#, r#","https://a""#.repeat(10));
        assert_eq!(reg(&eleven), inv(r, "Too big: expected array to have <=10 items"));
        assert_eq!(reg(r#"{"redirect_uris":["https://a"],"client_name":null}"#), inv(m, "Invalid input: expected string, received null"));
        let opt = r#"Invalid option: expected one of "none"|"client_secret_post"|"client_secret_basic""#;
        assert_eq!(reg(r#"{"redirect_uris":["https://a"],"token_endpoint_auth_method":"x"}"#), inv(m, opt));
        assert_eq!(reg(r#"{"redirect_uris":["https://a"],"token_endpoint_auth_method":null}"#), inv(m, opt));
        assert_eq!(reg(r#"{"redirect_uris":["https://a"],"grant_types":"x"}"#), inv(m, "Invalid input: expected array, received string"));
        assert_eq!(
            reg(r#"{"redirect_uris":["https://a"],"grant_types":[1,"a",null]}"#),
            inv(m, "Invalid input: expected string, received number. Invalid input: expected string, received null")
        );
        assert_eq!(reg(r#"{"redirect_uris":["https://a"],"response_types":{}}"#), inv(m, "Invalid input: expected array, received object"));
        assert_eq!(
            reg(r#"{"client_name":1,"redirect_uris":"x","token_endpoint_auth_method":"y","grant_types":[2],"response_types":3}"#),
            inv(r, &format!("Invalid input: expected string, received number. Invalid input: expected array, received string. {opt}. Invalid input: expected string, received number. Invalid input: expected array, received number"))
        );
        assert_eq!(reg(r#"{"redirect_uris":["https://a#x"]}"#), inv(r, "A redirect URI is not allowed"));
        assert_eq!(reg(r#"{"redirect_uris":["javascript:alert(1)"]}"#), inv(r, "A redirect URI is not allowed"));
        assert_eq!(reg(r#"{"redirect_uris":[],"grant_types":[1]}"#), inv(r, "Too small: expected array to have >=1 items. Invalid input: expected string, received number"));
        assert_eq!(reg(r#"{"redirect_uris":["http://evil"],"token_endpoint_auth_method":"bad"}"#), inv(r, &format!("A redirect URI is not allowed. {opt}")));
        assert_eq!(reg(r#"{"redirect_uris":["not a url"]}"#), inv(r, "A redirect URI is not allowed"));
        assert_eq!(reg(r#"{"redirect_uris":[""]}"#), inv(r, "A redirect URI is not allowed"));
        assert_eq!(reg(r#"{"redirect_uris":[],"client_name":3}"#), inv(r, "Invalid input: expected string, received number. Too small: expected array to have >=1 items"));
        let long = format!(r#"{{"redirect_uris":["https://a/{}"]}}"#, "x".repeat(2000));
        assert_eq!(reg(&long), inv(r, "Too big: expected string to have <=2000 characters"));
        let long_bad = format!(r#"{{"redirect_uris":["http://e/{}"]}}"#, "x".repeat(2000));
        assert_eq!(reg(&long_bad), inv(r, "Too big: expected string to have <=2000 characters. A redirect URI is not allowed"));
        assert_eq!(reg(&format!(r#"{{"redirect_uris":["https://a"],"client_name":"{}"}}"#, "x".repeat(121))), inv(m, "Too big: expected string to have <=120 characters"));
        // Code points, not UTF-16 units: 61 emoji pass, 121 do not.
        assert!(matches!(reg(&format!(r#"{{"redirect_uris":["https://a"],"client_name":"{}"}}"#, "😀".repeat(61))), RegOut::Valid { .. }));
        assert_eq!(reg(&format!(r#"{{"redirect_uris":["https://a"],"client_name":"{}"}}"#, "😀".repeat(121))), inv(m, "Too big: expected string to have <=120 characters"));
        // Valid ones.
        assert_eq!(
            reg(r#"{"redirect_uris":["https://a#","cursor://anysphere/cb","http://127.0.0.1:3000/cb","http://[::1]/x","http://LOCALHOST/","HTTPS://A.com"],"client_name":"   Claude  ","token_endpoint_auth_method":"client_secret_basic"}"#),
            RegOut::Valid {
                name: "Claude".into(),
                uris: vec!["https://a#".into(), "cursor://anysphere/cb".into(), "http://127.0.0.1:3000/cb".into(), "http://[::1]/x".into(), "http://LOCALHOST/".into(), "HTTPS://A.com".into()],
                method: "client_secret_basic"
            }
        );
        assert_eq!(reg(r#"{"redirect_uris":["https://a"],"client_name":"\u00a0 "}"#), RegOut::Valid { name: "AI client".into(), uris: vec!["https://a".into()], method: "none" });
        assert_eq!(reg("  "), RegOut::NotJson);
        assert!(decide_register(b"{not json").is_err());
        assert!(decide_register(br#"{"redirect_uris":["https://a b"]}"#).is_err());
    }

    #[tokio::test]
    async fn register_writes_the_client_and_answers_once_with_the_secret() {
        let mut db = Fake::default();
        let v = register(&mut db, "Cursor", &["cursor://cb".to_string()], "client_secret_post", t0()).await.unwrap();
        let keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["client_id", "client_secret", "client_name", "redirect_uris", "token_endpoint_auth_method", "grant_types", "response_types", "client_id_issued_at"]);
        assert_eq!(v["client_id_issued_at"], 1_800_000_000);
        let secret = v["client_secret"].as_str().unwrap();
        assert!(secret.starts_with("kmcs_") && v["client_id"].as_str().unwrap().starts_with("kmcl_"));
        assert_eq!(db.clients[0].secret_hash.as_deref(), Some(sha_hex(secret).as_str()));
        // The stored row authenticates with the secret, and only with it.
        assert!(client_authenticates(&db.clients[0], Some(secret)));
        assert!(!client_authenticates(&db.clients[0], Some("kmcs_other")));
        let p = register(&mut db, "AI client", &["https://a".to_string()], "none", t0()).await.unwrap();
        assert!(p.get("client_secret").is_none());
        assert_eq!(db.clients[1].secret_hash, None);
    }

    #[tokio::test]
    async fn responses_carry_cors() {
        let r = oauth_fail("invalid_client", "Unknown client or wrong secret", 401);
        assert_eq!(r.status().as_u16(), 401);
        assert_eq!(r.headers()["content-type"], "application/json");
        assert_eq!(r.headers()["cache-control"], "no-store");
        assert_eq!(r.headers()["access-control-allow-origin"], "*");
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        assert_eq!(&b[..], br#"{"error":"invalid_client","error_description":"Unknown client or wrong secret"}"#);
        let e = with_cors(200, None);
        assert!(e.headers().get("content-type").is_none());
        assert_eq!(e.headers()["access-control-expose-headers"], "www-authenticate");
        assert_eq!(preflight(&Method::OPTIONS).unwrap().status().as_u16(), 204);
        assert_eq!(preflight(&Method::GET).unwrap().status().as_u16(), 501);
        assert!(preflight(&Method::POST).is_none());
    }
}
