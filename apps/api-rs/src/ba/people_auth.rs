//! The mobile app's email-code sign-in (routers/mobile-auth.ts `requestCode` / `verifyCode`,
//! `base` procedures: no session). Step for step as TS: the input, the two rate limits (IP
//! first, then email), Better Auth's code send / check (the same code as the `/email-otp`
//! routes in `routes.rs`, without Better Auth's own route limiter, which server calls skip),
//! then for a good code: the browser session Better Auth opened is closed and the app gets a
//! fresh token pair (`issueMobileSession`, tokens stored as SHA-256 only).
//!
//! Hands back to TS before anything is counted or written: input Zod would refuse (TS answers
//! its own 400), a non-ASCII email (JS lower-casing), no Redis, no auth config, no platform
//! email sender (TS prints or refuses the code). Every database step runs on its own like
//! Better Auth (a wrong code's spent attempt is kept).
use axum::http::{HeaderMap, Method};
use base64::Engine;
use chrono::Duration;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{mail, store, Req};
use crate::procs::R;
use crate::rpc::{Out, RpcError, V};
use crate::AppState;

const PATHS: &[&str] = &["mobileAuth.requestCode", "mobileAuth.verifyCode"];

const ACCESS_PREFIX: &str = "kmm_at_";
const REFRESH_PREFIX: &str = "kmm_rt_";
const MIN: i64 = 60 * 1000;

pub fn handles(path: &str) -> bool {
    PATHS.contains(&path)
}

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Out {
    let r = match path {
        "mobileAuth.requestCode" => request_code(st, headers, &input).await,
        "mobileAuth.verifyCode" => verify_code(st, headers, &input).await,
        _ => return fb("not ported"),
    };
    match r {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `Email = z.string().trim().toLowerCase().pipe(z.email().max(254))`.
fn email_of(input: &Value) -> R<String> {
    let Some(Value::String(raw)) = input.get("email") else { return Err(fb("input: email (TS gives the Zod error)")) };
    let t = js_trim(raw);
    if !t.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let e = t.to_ascii_lowercase();
    if e.len() > 254 || !super::routes::plain_email(&e) {
        return Err(fb("input: email (TS gives the Zod error)"));
    }
    Ok(e)
}

/// `clientIp(context.headers)`: `cf-connecting-ip` behind Cloudflare, else `unknown`.
fn client_ip(headers: &HeaderMap) -> R<String> {
    let Some(cfg) = super::config() else { return Err(fb("auth config missing (client IP)")) };
    let cf = if cfg.cloudflare { super::limit::clean_address(headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok())) } else { None };
    Ok(cf.unwrap_or_else(|| "unknown".into()))
}

/// `limit(context, scope, id, rule)`: `ratelimit:<scope>:<id>`, TS's message and retry data.
async fn limit(st: &AppState, scope: &str, id: &str, max: i64, window_ms: i64) -> R<()> {
    let rd = st.redis.as_ref().ok_or_else(|| fb("no REDIS_URL (mobile rate limit)"))?;
    match super::limit::sliding(rd, &format!("ratelimit:{scope}:{id}"), max, window_ms).await.map_err(|e| fb(store::internal("mobile limit", e)))? {
        None => Ok(()),
        Some(retry_ms) => Err(Out::Err(
            RpcError::new("TOO_MANY_REQUESTS", 429, "Too many attempts. Please wait and try again.").with_data(json!({ "retryAfterSeconds": ((retry_ms + 999) / 1000).max(1) })),
        )),
    }
}

/// Everything that must hold before a limit is counted (a hand back after it would count twice).
fn preflight(st: &AppState) -> R<()> {
    if st.redis.is_none() {
        return Err(fb("no REDIS_URL (mobile rate limit)"));
    }
    if super::config().is_none() {
        return Err(fb("auth config missing"));
    }
    Ok(())
}

/// `mobileAuth.requestCode`: a 6-digit sign-in code to the email.
async fn request_code(st: &AppState, headers: &HeaderMap, input: &Value) -> R<V> {
    let email = email_of(input)?;
    preflight(st)?;
    // No platform sender: TS prints the code (development) or refuses; it answers itself.
    let Some(platform) = mail::platform() else { return Err(fb("no platform email sender")) };
    let ip = client_ip(headers)?;
    limit(st, "mobile-otp-send:ip", &ip, 10, 10 * MIN).await?;
    limit(st, "mobile-otp-send:email", &email, 5, 10 * MIN).await?;
    // `auth.api.sendVerificationOTP({ email, type: 'sign-in' })`; any failure is TS's 503.
    let unavailable = || Out::Err(RpcError::new("SERVICE_UNAVAILABLE", 503, "Could not send the code. Try again in a minute."));
    let db = st.pool.get().await.map_err(|e| {
        store::internal("pool", e);
        unavailable()
    })?;
    let now = store::now_ms();
    let otp = store::random_string(6, b"0123456789");
    let identifier = format!("sign-in-otp-{email}");
    if let Err(e) = store::create_verification(&db, &identifier, &format!("{otp}:0"), now + Duration::minutes(10), now).await {
        eprintln!("auth: mobile code not stored: {e}");
        return Err(unavailable());
    }
    if !mail::send_login_code(platform, &email, &otp).await {
        return Err(unavailable());
    }
    Ok(V::obj().set("sent", true).build())
}

fn sha256_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `newToken(prefix)`: 32 random bytes, base64url.
fn new_token(prefix: &str) -> String {
    format!("{prefix}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(store::random_bytes(32)))
}

/// `mobileAuth.verifyCode`: a good code buys the app a token pair.
async fn verify_code(st: &AppState, headers: &HeaderMap, input: &Value) -> R<V> {
    let email = email_of(input)?;
    // otp: z.string().trim().regex(/^\d{6}$/)
    let Some(Value::String(raw_otp)) = input.get("otp") else { return Err(fb("input: otp (TS gives the Zod error)")) };
    let otp = js_trim(raw_otp).to_string();
    if otp.len() != 6 || !otp.bytes().all(|b| b.is_ascii_digit()) {
        return Err(fb("input: otp (TS gives the Zod error)"));
    }
    // deviceName: z.string().trim().max(100).optional()
    let device: Option<String> = match input.get("deviceName") {
        None => None,
        Some(Value::String(d)) => {
            let t = js_trim(d);
            if t.encode_utf16().count() > 100 {
                return Err(fb("input: deviceName (TS gives the Zod error)"));
            }
            Some(t.to_string())
        }
        Some(_) => return Err(fb("input: deviceName (TS gives the Zod error)")),
    };
    preflight(st)?;
    let cfg = super::config().ok_or_else(|| fb("auth config missing"))?;
    let ip = client_ip(headers)?;
    limit(st, "mobile-otp-verify:ip", &ip, 30, 10 * MIN).await?;
    limit(st, "mobile-otp-verify:email", &email, 10, 10 * MIN).await?;

    let bad_code = || Out::Err(RpcError::new("UNAUTHORIZED", 401, "That code did not work. Check it and try again.").with_data(json!({ "reason": "invalid_code" })));
    let db = st.pool.get().await.map_err(|e| {
        store::internal("pool", e);
        bad_code()
    })?;
    // `signInHeaders`: only these reach Better Auth (session IP / browser, sign-in log place).
    let mut fwd = HeaderMap::new();
    for name in ["user-agent", "cf-connecting-ip", "cf-ipcity", "cf-ipcountry"] {
        if let Some(v) = headers.get(name).filter(|v| !v.is_empty()) {
            fwd.insert(name, v.clone());
        }
    }
    let req = Req { method: Method::POST, path: "/sign-in/email-otp".into(), query: vec![], headers: fwd, body: None, cookies: vec![] };
    let now = store::now_ms();
    // TS turns every failure of `signInEmailOTP` into the same 401.
    let (session, user) = match super::routes::otp_sign_in(&db, cfg, &req, &email, &otp, now).await {
        Ok(Ok(signed)) => signed,
        Ok(Err(_)) | Err(_) => return Err(bad_code()),
    };
    // `closeBetterAuthSession`: the app gets tokens, never the browser-style session.
    let token = session.get("token").and_then(Value::as_str).unwrap_or("").to_string();
    db.execute(r#"delete from "session" where "session"."token" = $1"#, &[&token]).await.map_err(crate::procs::db_err)?;
    let user_id = user.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    // `mobileStoresOf(...).filter(hasStore)`: one store becomes the app's active one.
    let rows = db
        .query(
            "select o.id as organization_id, resolve_store_for_organization(o.id)::text as store_id
             from member m join organization o on o.id = m.organization_id where m.user_id = $1 order by o.name",
            &[&user_id],
        )
        .await
        .map_err(crate::procs::db_err)?;
    let with_store: Vec<String> = rows.iter().filter(|r| r.get::<_, Option<String>>(1).is_some()).map(|r| r.get(0)).collect();
    let active = if with_store.len() == 1 { with_store.first().cloned() } else { None };
    // `issueMobileSession`: one transaction, both token hashes.
    let access = new_token(ACCESS_PREFIX);
    let refresh = new_token(REFRESH_PREFIX);
    let issued = store::now_ms();
    let (access_at, refresh_at) = (issued + Duration::milliseconds(15 * MIN), issued + Duration::milliseconds(60 * 24 * 60 * MIN));
    let device = device.filter(|d| !d.is_empty());
    let mut db = db;
    let tx = db.transaction().await.map_err(crate::procs::db_err)?;
    let id_row = tx
        .query_one(
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "mobile_session" ("id", "user_id", "device_name", "active_organization_id", "access_token_hash", "access_expires_at", "expires_at", "created_at", "last_used_at", "reauthenticated_at") values ({}::text, $1, $2, $3, $4, $5, $6, $7, $7, $7) returning "id""#,
                crate::procs::writes::NEW_ID_SQL
            ),
            &[&user_id, &device, &active, &sha256_hex(&access), &access_at, &refresh_at, &issued],
        )
        .await
        .map_err(crate::procs::db_err)?;
    let sid: String = id_row.get(0);
    tx.execute(
        r#"insert into "mobile_refresh_token" ("token_hash", "session_id", "expires_at", "created_at") values ($1, $2, $3, $4)"#,
        &[&sha256_hex(&refresh), &sid, &refresh_at, &issued],
    )
    .await
    .map_err(crate::procs::db_err)?;
    tx.commit().await.map_err(crate::procs::db_err)?;
    Ok(V::obj()
        .set("tokenType", "Bearer")
        .set("accessToken", access)
        .set("accessTokenExpiresAt", V::Date(access_at))
        .set("refreshToken", refresh)
        .set("refreshTokenExpiresAt", V::Date(refresh_at))
        .set(
            "user",
            V::obj()
                .set("id", user_id)
                .set("email", user.get("email").and_then(Value::as_str).unwrap_or("").to_string())
                .set("name", user.get("name").and_then(Value::as_str).unwrap_or("").to_string())
                .build(),
        )
        .set("activeOrganizationId", active.map(V::S).unwrap_or(V::Null))
        .build())
}
