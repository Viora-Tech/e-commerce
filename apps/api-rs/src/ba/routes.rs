//! The Better Auth endpoints answered in Rust. Each one mirrors the 1.7.14 source it names;
//! `tools/auth_parity.ts` compares answers, cookies and rows with TS.
use axum::http::Method;
use base64::Engine;
use serde_json::{json, Map, Value};

use super::cookies;
use super::store::{self, now_ms, Read, ReadOpts, Sess};
use super::{fallback, limit, Config, Out, Reply, Req};
use crate::AppState;

// rust-api-ok: auth tables are platform-level (no store_id, no RLS), like the Drizzle adapter
pub async fn route(st: &AppState, cfg: &Config, req: &Req) -> Out {
    let path = req.path.trim_end_matches('/');
    let path = if path.is_empty() { "/" } else { path };
    // Only the routes below; every other path (and method) is TS's.
    let known = matches!(
        (&req.method, path),
        (&Method::GET, "/get-session")
            | (&Method::POST, "/get-session")
            | (&Method::POST, "/sign-out")
            | (&Method::POST, "/sign-in/email-otp")
            | (&Method::GET, "/organization/list")
            | (&Method::POST, "/organization/set-active")
            | (&Method::GET, "/passkey/list-user-passkeys")
            | (&Method::POST, "/passkey/delete-passkey")
            | (&Method::POST, "/passkey/update-passkey")
            | (&Method::GET, "/passkey/generate-authenticate-options")
            | (&Method::GET, "/passkey/generate-register-options")
            | (&Method::POST, "/sign-in/reviewer-password")
    );
    if !known {
        return fallback("not ported");
    }
    if path == "/sign-in/reviewer-password" && cfg.reviewer.is_none() {
        return fallback("reviewer sign-in off");
    }
    if let Some(r) = limit::check(st, cfg, req).await {
        return Out::Done(r);
    }
    if req.method == Method::POST {
        // Redirect targets in the body are checked against trusted origins by TS.
        if let Some(b) = req.body.as_ref().and_then(|b| b.as_object()) {
            if ["callbackURL", "redirectTo", "errorCallbackURL", "newUserCallbackURL"].iter().any(|k| b.contains_key(*k)) {
                return fallback("redirect URL in body");
            }
        }
        if req.query("callbackURL").is_some() {
            return fallback("callbackURL in query");
        }
        if let Err(o) = origin_check(cfg, req) {
            return o;
        }
    }
    let secret = st.secret.as_str();
    if secret.is_empty() {
        return fallback("AUTH_SECRET not set");
    }
    let db = match st.pool.get().await {
        Ok(c) => c,
        Err(e) => return fallback(format!("pool: {e}")),
    };
    let r = match path {
        "/get-session" => get_session(&db, cfg, req, secret).await,
        "/sign-out" => sign_out(&db, cfg, req, secret).await,
        "/sign-in/email-otp" => sign_in_otp(&db, cfg, req, secret).await,
        "/organization/list" => org_list(&db, cfg, req, secret).await,
        "/organization/set-active" => set_active(&db, cfg, req, secret).await,
        "/passkey/list-user-passkeys" => passkey_list(&db, cfg, req, secret).await,
        "/passkey/delete-passkey" => passkey_delete(&db, cfg, req, secret).await,
        "/passkey/update-passkey" => passkey_update(&db, cfg, req, secret).await,
        "/passkey/generate-authenticate-options" => passkey_auth_options(&db, cfg, req, secret).await,
        "/passkey/generate-register-options" => passkey_register_options(&db, cfg, req, secret).await,
        "/sign-in/reviewer-password" => reviewer(&db, cfg, req, secret).await,
        _ => Err(fallback("not ported")),
    };
    match r {
        Ok(reply) => Out::Done(reply),
        Err(o) => o,
    }
}

type R = Result<Reply, Out>;

fn fb(e: String) -> Out {
    Out::Fallback(e)
}

fn dbe(e: tokio_postgres::Error) -> Out {
    Out::Fallback(store::db_err(e))
}

/// `validateOrigin` (origin-check.ts): only when the request carries cookies.
fn origin_check(cfg: &Config, req: &Req) -> Result<(), Out> {
    if !req.headers.contains_key(axum::http::header::COOKIE) {
        return Ok(());
    }
    let origin = req.header("origin").unwrap_or("");
    if origin == "null" {
        // TS may infer the base URL from sec-fetch-site; leave that to TS.
        return Err(fallback("null origin"));
    }
    let o = if origin.is_empty() { req.header("referer").unwrap_or("") } else { origin };
    let invalid = || Err(Out::Done(Reply::new().error(403, "INVALID_ORIGIN", "Invalid origin")));
    if o.is_empty() {
        return Err(Out::Done(Reply::new().error(403, "MISSING_OR_NULL_ORIGIN", "Missing or null Origin")));
    }
    if o.starts_with('/') {
        return invalid();
    }
    let Ok(parsed) = url::Url::parse(o) else { return invalid() };
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(fallback("custom scheme origin"));
    }
    let got = parsed.origin().ascii_serialization();
    if cfg.trusted.iter().any(|t| *t == got) {
        Ok(())
    } else {
        eprintln!("auth: invalid origin");
        invalid()
    }
}

/// The session for an endpoint behind `sessionMiddleware`: None → 401.
async fn need_session(db: &store::Db, cfg: &Config, req: &Req, out: &mut Reply, secret: &str) -> Result<Option<Sess>, Out> {
    let opts = ReadOpts { disable_cache: false, disable_refresh: false };
    match store::read_session(db, cfg, req, out, secret, &opts).await.map_err(fb)? {
        Read::Some(s) => Ok(Some(s)),
        Read::None | Read::Failed => Ok(None),
    }
}

fn unauthorized() -> Reply {
    Reply::new().error(401, "UNAUTHORIZED", "Unauthorized")
}

/// `z.coerce.boolean()`: any non-empty string is true.
fn coerce_bool(v: Option<&str>) -> bool {
    v.map(|s| !s.is_empty()).unwrap_or(false)
}

fn body_obj(req: &Req) -> Option<&Map<String, Value>> {
    req.body.as_ref().and_then(|b| b.as_object())
}

/// The body has only these keys (anything else: TS validates it).
fn only_keys(b: &Map<String, Value>, allowed: &[&str]) -> bool {
    b.keys().all(|k| allowed.contains(&k.as_str()))
}

// ---- /get-session (api/routes/session.ts) ----

async fn get_session(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let mut out = Reply::new();
    out.headers.push(("cache-control", "no-store".into()));
    out.headers.push(("pragma", "no-cache".into()));
    if req.method == Method::POST {
        return Ok(out.error(405, "METHOD_NOT_ALLOWED_DEFER_SESSION_REQUIRED", "POST method requires deferSessionRefresh to be enabled in session config"));
    }
    if req.query.iter().any(|(k, _)| k != "disableCookieCache" && k != "disableRefresh") {
        return Err(fallback("unknown get-session query"));
    }
    let opts = ReadOpts {
        disable_cache: coerce_bool(req.query("disableCookieCache")),
        disable_refresh: coerce_bool(req.query("disableRefresh")),
    };
    match store::read_session(db, cfg, req, &mut out, secret, &opts).await.map_err(fb)? {
        Read::Some(s) => Ok(out.json(json!({ "session": s.session, "user": s.user }))),
        Read::None => Ok(out.json(Value::Null)),
        Read::Failed => Ok(out.error(401, "FAILED_TO_GET_SESSION", "Failed to get session")),
    }
}

// ---- /sign-out (api/routes/sign-out.ts); Google has no end-session URL ----

async fn sign_out(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    match &req.body {
        None => {}
        Some(Value::Object(b)) if only_keys(b, &["disableRedirect", "state"]) => {}
        Some(_) => return Err(fallback("sign-out body")),
    }
    let mut out = Reply::new();
    if let Some(token) = cookies::get_signed(req, &cookies::name(cfg, cookies::SESSION_TOKEN), secret) {
        if let Err(e) = store::delete_session(db, &token).await {
            eprintln!("auth: sign-out delete failed: {e}");
        }
    }
    cookies::delete_session(cfg, req, &mut out);
    Ok(out.json(json!({ "success": true })))
}

// ---- /sign-in/email-otp (plugins/email-otp/routes.ts) ----

fn otp_err(code: &str) -> Reply {
    match code {
        "OTP_EXPIRED" => Reply::new().error(400, code, "OTP expired"),
        "TOO_MANY_ATTEMPTS" => Reply::new().error(403, code, "Too many attempts"),
        _ => Reply::new().error(400, "INVALID_OTP", "Invalid OTP"),
    }
}

/// Split at the last `:` (`splitAtLastColon`).
fn split_last_colon(s: &str) -> (&str, &str) {
    match s.rfind(':') {
        Some(i) => (&s[..i], &s[i + 1..]),
        None => (s, ""),
    }
}

/// JS `parseInt(s || "0")` for the attempt counter (digits whenever Better Auth wrote it).
fn parse_attempts(s: &str) -> Option<i64> {
    let s = if s.is_empty() { "0" } else { s };
    let digits: String = s.trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// better-auth `constantTimeEqual`: every byte compared, lengths folded in.
fn ct_eq_any(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut c = (a.len() ^ b.len()) as u32;
    for i in 0..a.len().max(b.len()) {
        c |= (*a.get(i).unwrap_or(&0) ^ *b.get(i).unwrap_or(&0)) as u32;
    }
    c == 0
}

fn client_ip(cfg: &Config, req: &Req) -> String {
    if cfg.cloudflare {
        if let Some(ip) = req.header("cf-connecting-ip").map(str::trim).filter(|s| !s.is_empty()) {
            return ip.to_string();
        }
    }
    String::new()
}

const USER_RET: &str = "id as u_id, name as u_name, email as u_email, email_verified as u_email_verified, image as u_image, created_at as u_created_at, updated_at as u_updated_at";

async fn sign_in_otp(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let Some(b) = body_obj(req) else { return Err(fallback("sign-in body")) };
    let (Some(email), Some(otp)) = (b.get("email").and_then(|v| v.as_str()), b.get("otp").and_then(|v| v.as_str())) else {
        return Err(fallback("sign-in body (TS gives the Zod message)"));
    };
    if !only_keys(b, &["email", "otp"]) {
        return Err(fallback("sign-in body has extra fields"));
    }
    if !email.is_ascii() {
        return Err(fallback("non-ASCII email (JS lowercasing)"));
    }
    let email = email.to_ascii_lowercase();
    let identifier = format!("sign-in-otp-{email}");
    let now = now_ms();

    // findVerificationValue: the newest row, then Better Auth deletes every expired row.
    let find = db.prepare_cached("select expires_at from verification where identifier = $1 order by created_at desc limit 1").await.map_err(dbe)?;
    let existing = db.query_opt(&find, &[&identifier]).await.map_err(dbe)?;
    let cleanup = db.prepare_cached("delete from verification where expires_at < $1").await.map_err(dbe)?;
    db.execute(&cleanup, &[&now]).await.map_err(dbe)?;
    if let Some(row) = existing {
        let exp: chrono::DateTime<chrono::Utc> = row.get(0);
        if exp < now {
            let del = db.prepare_cached("delete from verification where identifier = $1").await.map_err(dbe)?;
            db.execute(&del, &[&identifier]).await.map_err(dbe)?;
            return Ok(otp_err("OTP_EXPIRED"));
        }
    }
    // consumeVerificationValue: one statement deletes the identifier's rows and only one racer
    // gets them back, so a right code works once.
    let consume = db.prepare_cached("delete from verification where identifier = $1 returning value, expires_at, created_at").await.map_err(dbe)?;
    let rows = db.query(&consume, &[&identifier]).await.map_err(dbe)?;
    let Some(latest) = rows.iter().max_by_key(|r| r.get::<_, chrono::DateTime<chrono::Utc>>("created_at")) else {
        return Ok(otp_err("INVALID_OTP"));
    };
    let value: String = latest.get("value");
    let expires: chrono::DateTime<chrono::Utc> = latest.get("expires_at");
    if expires < now {
        return Ok(otp_err("INVALID_OTP"));
    }
    let (stored, attempts) = split_last_colon(&value);
    let used = parse_attempts(attempts);
    if used.map(|u| u >= 3).unwrap_or(false) {
        return Ok(otp_err("TOO_MANY_ATTEMPTS"));
    }
    if !ct_eq_any(otp, stored) {
        let next = used.map(|u| (u + 1).to_string()).unwrap_or_else(|| "NaN".into());
        let ins = db
            .prepare_cached("insert into verification (id, identifier, value, expires_at, created_at, updated_at) values ($1, $2, $3, $4, $5, $5)")
            .await
            .map_err(dbe)?;
        db.execute(&ins, &[&store::gen_id(), &identifier, &format!("{stored}:{next}"), &expires, &now]).await.map_err(dbe)?;
        return Ok(otp_err("INVALID_OTP"));
    }

    let user = match store::find_user_by_email(db, &email).await.map_err(fb)? {
        None => {
            // createUser: email verified, empty name, no photo (the create hook drops it).
            // rust-api-ok: USER_RET is a fixed column list
            let sql = format!("insert into \"user\" (id, name, email, email_verified, image, created_at, updated_at) values ($1, '', $2, true, null, $3, $3) returning {USER_RET}");
            let st = db.prepare_cached(&sql).await.map_err(dbe)?;
            let row = db.query_one(&st, &[&store::gen_id(), &email, &now]).await.map_err(dbe)?;
            store::user_json_prefixed(&row, "u_")
        }
        Some(u) if u.get("emailVerified") == Some(&Value::Bool(true)) => u,
        Some(u) => {
            // revokeUnprovenAccountAccess: whoever made this account had not proved the inbox;
            // the code proves it now, so its linked accounts and sessions go.
            let id = u.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let st1 = db.prepare_cached("delete from account where user_id = $1").await.map_err(dbe)?;
            db.execute(&st1, &[&id]).await.map_err(dbe)?;
            let st2 = db.prepare_cached("delete from session where user_id = $1").await.map_err(dbe)?;
            db.execute(&st2, &[&id]).await.map_err(dbe)?;
            // rust-api-ok: USER_RET is a fixed column list
            let sql = format!("update \"user\" set email_verified = true, updated_at = $2 where id = $1 returning {USER_RET}");
            let st3 = db.prepare_cached(&sql).await.map_err(dbe)?;
            match db.query_opt(&st3, &[&id, &now]).await.map_err(dbe)? {
                Some(row) => store::user_json_prefixed(&row, "u_"),
                None => return Ok(otp_err("INVALID_OTP")),
            }
        }
    };
    let user_id = user.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let session = open_session(db, cfg, req, &user_id, "/sign-in/email-otp", now).await?;
    let sess = Sess { session, user: user.clone() };
    let mut out = Reply::new();
    store::set_session_cookie(cfg, req, &mut out, secret, &sess, None, now);
    Ok(out.json(json!({ "token": sess.token(), "user": user })))
}

/// `createSession` + the `session.create.after` hook (`recordMemberSignIn`).
async fn open_session(db: &store::Db, cfg: &Config, req: &Req, user_id: &str, path: &str, now: chrono::DateTime<chrono::Utc>) -> Result<Value, Out> {
    let ua = req.header("user-agent").unwrap_or("").to_string();
    let session = store::create_session(db, user_id, &client_ip(cfg, req), &ua, now).await.map_err(fb)?;
    store::record_sign_in(db, cfg, req, user_id, &session, path).await;
    Ok(session)
}

// ---- /sign-in/reviewer-password (packages/auth/src/reviewer.ts) ----

async fn reviewer(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let Some((want_email, want_password)) = cfg.reviewer.as_ref() else { return Err(fallback("reviewer off")) };
    let b = body_obj(req);
    let email = b.and_then(|b| b.get("email")).and_then(|v| v.as_str()).unwrap_or("");
    if !email.is_ascii() {
        return Err(fallback("non-ASCII email"));
    }
    let email = email.trim_matches(|c: char| c.is_ascii_whitespace()).to_ascii_lowercase();
    let password = b.and_then(|b| b.get("password")).and_then(|v| v.as_str()).unwrap_or("");
    // Both compared every time, so the timing does not say which one was wrong.
    let email_ok = ct_eq_any(&email, want_email);
    let password_ok = ct_eq_any(password, want_password);
    let refused = || Reply::new().error(401, "INVALID_CREDENTIALS", "Wrong email or password.");
    if !email_ok || !password_ok {
        return Ok(refused());
    }
    let Some(user) = store::find_user_by_email(db, &email).await.map_err(fb)? else {
        return Ok(refused());
    };
    let now = now_ms();
    let user_id = user.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let session = open_session(db, cfg, req, &user_id, "/sign-in/reviewer-password", now).await?;
    let mut out = Reply::new();
    store::set_session_cookie(cfg, req, &mut out, secret, &Sess { session, user }, None, now);
    Ok(out.json(json!({ "ok": true })))
}

// ---- organizations (plugins/organization/routes/crud-org.ts) ----

async fn org_list(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let mut out = Reply::new();
    let Some(s) = need_session(db, cfg, req, &mut out, secret).await? else { return Ok(unauthorized()) };
    let st = db
        .prepare_cached("select o.id, o.name, o.slug, o.logo, o.created_at, o.metadata from member m join organization o on o.id = m.organization_id where m.user_id = $1 limit 1000")
        .await
        .map_err(dbe)?;
    let rows = db.query(&st, &[&s.user_id()]).await.map_err(dbe)?;
    Ok(out.json(Value::Array(rows.iter().map(store::org_json).collect())))
}

async fn find_org(db: &store::Db, by_slug: bool, value: &str) -> Result<Option<Value>, Out> {
    let sql = if by_slug {
        "select id, name, slug, logo, created_at, metadata from organization where slug = $1 limit 1"
    } else {
        "select id, name, slug, logo, created_at, metadata from organization where id = $1 limit 1"
    };
    let st = db.prepare_cached(sql).await.map_err(dbe)?;
    Ok(db.query_opt(&st, &[&value]).await.map_err(dbe)?.map(|r| store::org_json(&r)))
}

async fn set_active(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let Some(b) = body_obj(req) else { return Err(fallback("set-active body")) };
    if !only_keys(b, &["organizationId", "organizationSlug"]) {
        return Err(fallback("set-active body has extra fields"));
    }
    let org_id: Option<Option<String>> = match b.get("organizationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => Some(Some(s.clone())),
        Some(_) => return Err(fallback("set-active organizationId type")),
    };
    let slug: Option<String> = match b.get("organizationSlug") {
        None => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(_) => return Err(fallback("set-active organizationSlug type")),
    };
    let mut out = Reply::new();
    let Some(sess) = need_session(db, cfg, req, &mut out, secret).await? else { return Ok(unauthorized()) };
    let now = now_ms();
    let active = sess.s("activeOrganizationId").map(str::to_string);
    let mut organization_id: Option<String> = match &org_id {
        Some(None) => {
            if active.is_none() {
                return Ok(out.json(Value::Null));
            }
            let Some(session) = store::update_session_org(db, sess.token(), None, now).await.map_err(fb)? else {
                return Ok(out.json(Value::Null));
            };
            store::set_session_cookie(cfg, req, &mut out, secret, &Sess { session, user: sess.user.clone() }, None, now);
            return Ok(out.json(Value::Null));
        }
        Some(Some(s)) => Some(s.clone()),
        None => None,
    };
    let empty = |o: &Option<String>| o.as_deref().map(str::is_empty).unwrap_or(true);
    // `!organizationId && !organizationSlug`: the active one.
    if empty(&organization_id) && empty(&slug) {
        match active {
            None => return Ok(out.json(Value::Null)),
            Some(a) => organization_id = Some(a),
        }
    }
    if empty(&organization_id) {
        if let Some(sl) = slug.as_deref().filter(|s| !s.is_empty()) {
            match find_org(db, true, sl).await? {
                None => return Ok(out.error(400, "ORGANIZATION_NOT_FOUND", "Organization not found")),
                Some(o) => organization_id = o.get("id").and_then(|v| v.as_str()).map(str::to_string),
            }
        }
    }
    let Some(oid) = organization_id.filter(|s| !s.is_empty()) else {
        return Ok(out.error(400, "ORGANIZATION_NOT_FOUND", "Organization not found"));
    };
    let st = db.prepare_cached("select 1 from member where user_id = $1 and organization_id = $2 limit 1").await.map_err(dbe)?;
    if db.query_opt(&st, &[&sess.user_id(), &oid]).await.map_err(dbe)?.is_none() {
        store::update_session_org(db, sess.token(), None, now).await.map_err(fb)?;
        return Ok(out.error(403, "USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION", "User is not a member of the organization"));
    }
    let Some(org) = find_org(db, false, &oid).await? else {
        return Ok(out.error(400, "ORGANIZATION_NOT_FOUND", "Organization not found"));
    };
    if let Some(session) = store::update_session_org(db, sess.token(), Some(&oid), now).await.map_err(fb)? {
        store::set_session_cookie(cfg, req, &mut out, secret, &Sess { session, user: sess.user.clone() }, None, now);
    }
    Ok(out.json(org))
}

// ---- passkeys (@better-auth/passkey routes) ----

async fn passkey_list(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let mut out = Reply::new();
    let Some(s) = need_session(db, cfg, req, &mut out, secret).await? else { return Ok(unauthorized()) };
    // rust-api-ok: fixed column list
    let sql = format!("select {} from passkey where user_id = $1 limit 1000", store::PASSKEY_COLS);
    let st = db.prepare_cached(&sql).await.map_err(dbe)?;
    let rows = db.query(&st, &[&s.user_id()]).await.map_err(dbe)?;
    Ok(out.json(Value::Array(rows.iter().map(store::passkey_json).collect())))
}

/// `requireResourceOwnership` for a passkey: Ok when it is the member's, else the refusal.
async fn own_passkey(db: &store::Db, sess: &Sess, id: &str, forbidden: Option<(&str, &str)>) -> Result<Result<(), Reply>, Out> {
    let st = db.prepare_cached("select user_id from passkey where id = $1 limit 1").await.map_err(dbe)?;
    match db.query_opt(&st, &[&id]).await.map_err(dbe)? {
        None => Ok(Err(Reply::new().error(404, "PASSKEY_NOT_FOUND", "Passkey not found"))),
        Some(r) if r.get::<_, String>(0) != sess.user_id() => Ok(Err(match forbidden {
            Some((code, msg)) => Reply::new().error(401, code, msg),
            None => {
                let mut r = Reply::new();
                r.status = 401;
                r.body = None;
                r
            }
        })),
        Some(_) => Ok(Ok(())),
    }
}

async fn passkey_delete(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let Some(b) = body_obj(req) else { return Err(fallback("delete body")) };
    let Some(id) = b.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else { return Err(fallback("delete body")) };
    if !only_keys(b, &["id"]) {
        return Err(fallback("delete body has extra fields"));
    }
    let mut out = Reply::new();
    let Some(s) = need_session(db, cfg, req, &mut out, secret).await? else { return Ok(unauthorized()) };
    if let Err(refused) = own_passkey(db, &s, id, None).await? {
        return Ok(refused);
    }
    let st = db.prepare_cached("delete from passkey where id = $1 and user_id = $2").await.map_err(dbe)?;
    db.execute(&st, &[&id, &s.user_id()]).await.map_err(dbe)?;
    Ok(out.json(json!({ "status": true })))
}

async fn passkey_update(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let Some(b) = body_obj(req) else { return Err(fallback("update body")) };
    let (Some(id), Some(name)) = (b.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()), b.get("name").and_then(|v| v.as_str())) else {
        return Err(fallback("update body"));
    };
    if !only_keys(b, &["id", "name"]) {
        return Err(fallback("update body has extra fields"));
    }
    let mut out = Reply::new();
    let Some(s) = need_session(db, cfg, req, &mut out, secret).await? else { return Ok(unauthorized()) };
    let refusal = ("YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY", "You are not allowed to register this passkey");
    if let Err(refused) = own_passkey(db, &s, id, Some(refusal)).await? {
        return Ok(refused);
    }
    // rust-api-ok: fixed column list
    let sql = format!("update passkey set name = $2 where id = $1 and user_id = $3 returning {}", store::PASSKEY_COLS);
    let st = db.prepare_cached(&sql).await.map_err(dbe)?;
    match db.query_opt(&st, &[&id, &name, &s.user_id()]).await.map_err(dbe)? {
        Some(r) => Ok(out.json(json!({ "passkey": store::passkey_json(&r) }))),
        None => Ok(out.error(500, "FAILED_TO_UPDATE_PASSKEY", "Failed to update passkey")),
    }
}

/// The member's credentials for `allowCredentials` / `excludeCredentials`.
async fn credentials(db: &store::Db, user_id: &str) -> Result<Vec<Value>, Out> {
    let st = db.prepare_cached("select credential_id, transports from passkey where user_id = $1 limit 1000").await.map_err(dbe)?;
    let rows = db.query(&st, &[&user_id]).await.map_err(dbe)?;
    Ok(rows
        .iter()
        .map(|r| {
            let mut m = Map::new();
            m.insert("id".into(), r.get::<_, String>(0).into());
            if let Some(t) = r.get::<_, Option<String>>(1) {
                m.insert("transports".into(), Value::Array(t.split(',').map(Value::from).collect()));
            }
            m.insert("type".into(), "public-key".into());
            Value::Object(m)
        })
        .collect())
}

/// The challenge cookie and its `verification` row (`webAuthnChallengeCookie`, 5 minutes).
/// The verify step stays in TS and reads both exactly as the plugin wrote them.
async fn store_challenge(db: &store::Db, cfg: &Config, out: &mut Reply, secret: &str, data: &Value) -> Result<(), Out> {
    let token = store::random_string(32, store::URLSAFE);
    let name = cookies::name(cfg, cookies::PASSKEY);
    out.cookies.push(cookies::line(cfg, &name, &cookies::sign_value(&token, secret), Some(300)));
    let now = now_ms();
    let st = db
        .prepare_cached("insert into verification (id, identifier, value, expires_at, created_at, updated_at) values ($1, $2, $3, $4, $5, $5)")
        .await
        .map_err(dbe)?;
    db.execute(&st, &[&store::gen_id(), &token, &data.to_string(), &(now + chrono::Duration::seconds(300)), &now]).await.map_err(dbe)?;
    Ok(())
}

/// @simplewebauthn: 32 random bytes, base64url.
fn challenge() -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(store::random_bytes(32))
}

/// `/passkey/generate-authenticate-options`: `userVerification: preferred`; the member's own
/// credentials when signed in.
async fn passkey_auth_options(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    if !req.query.is_empty() {
        return Err(fallback("auth options query"));
    }
    let mut out = Reply::new();
    let opts = ReadOpts { disable_cache: false, disable_refresh: false };
    let sess = match store::read_session(db, cfg, req, &mut out, secret, &opts).await.map_err(fb)? {
        Read::Some(s) => Some(s),
        _ => None,
    };
    let creds = match &sess {
        Some(s) => credentials(db, s.user_id()).await?,
        None => Vec::new(),
    };
    let ch = challenge();
    let mut o = Map::new();
    o.insert("rpId".into(), cfg.rp_id.clone().into());
    o.insert("challenge".into(), ch.clone().into());
    if !creds.is_empty() {
        o.insert("allowCredentials".into(), Value::Array(creds));
    }
    o.insert("timeout".into(), 60000.into());
    o.insert("userVerification".into(), "preferred".into());
    let data = json!({ "expectedChallenge": ch, "userData": { "id": sess.as_ref().map(|s| s.user_id()).unwrap_or("") } });
    store_challenge(db, cfg, &mut out, secret, &data).await?;
    Ok(out.json(Value::Object(o)))
}

/// `/passkey/generate-register-options` (`freshSessionMiddleware`: a session under a day old).
async fn passkey_register_options(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    if !req.query.is_empty() {
        return Err(fallback("register options query"));
    }
    let Some(rp_name) = cfg.rp_name.clone() else { return Err(fallback("PASSKEY_RP_NAME not set")) };
    let mut out = Reply::new();
    let Some(s) = need_session(db, cfg, req, &mut out, secret).await? else { return Ok(unauthorized()) };
    let fresh = s.created_at().map(|c| now_ms() - c < store::FRESH_AGE).unwrap_or(false);
    if !fresh {
        return Ok(out.error(403, "SESSION_NOT_FRESH", "Session is not fresh"));
    }
    let name = s.u("email").filter(|e| !e.is_empty()).unwrap_or(s.user_id()).to_string();
    let creds = credentials(db, s.user_id()).await?;
    let user_handle = store::random_string(32, store::LOWER_DIGITS);
    let ch = challenge();
    let options = json!({
        "challenge": ch,
        "rp": { "name": rp_name, "id": cfg.rp_id },
        "user": {
            "id": base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(user_handle.as_bytes()),
            "name": name,
            "displayName": name,
        },
        "pubKeyCredParams": [
            { "alg": -8, "type": "public-key" },
            { "alg": -7, "type": "public-key" },
            { "alg": -257, "type": "public-key" },
        ],
        "timeout": 60000,
        "attestation": "none",
        "excludeCredentials": creds,
        "authenticatorSelection": { "residentKey": "preferred", "userVerification": "preferred", "requireResidentKey": false },
        "extensions": { "credProps": true },
        "hints": [],
    });
    let data = json!({
        "expectedChallenge": ch,
        "userData": { "id": s.user_id(), "name": name, "displayName": name },
        "context": null,
    });
    store_challenge(db, cfg, &mut out, secret, &data).await?;
    Ok(out.json(options))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attempts_and_colons() {
        assert_eq!(split_last_colon("123456:2"), ("123456", "2"));
        assert_eq!(split_last_colon("abc"), ("abc", ""));
        assert_eq!(parse_attempts(""), Some(0));
        assert_eq!(parse_attempts("3"), Some(3));
        assert_eq!(parse_attempts("x"), None);
    }

    #[test]
    fn constant_time_compare() {
        assert!(ct_eq_any("abc", "abc"));
        assert!(!ct_eq_any("abc", "abcd"));
        assert!(!ct_eq_any("", "a"));
        assert!(coerce_bool(Some("false")));
        assert!(!coerce_bool(Some("")));
    }
}
