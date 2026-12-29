//! Account → change the sign-in email, and Delete my account (packages/api/src/routers/account.ts
//! `requestEmailChange`, `confirmEmailChange`, `sendDeletionCode`, `deleteAccount`), with the
//! Better Auth 1.7.14 email-otp steps they call (`requestEmailChangeEmailOTP`,
//! `changeEmailEmailOTP`, `createVerificationOTP`, `checkVerificationOTP`; plugins/email-otp/routes.ts)
//! and the three platform emails (`deliverPlatformEmailChangeCode`, `deliverPlatformEmailChanged`,
//! `deliverPlatformAccountDeletionCode`) through the same sender as the sign-in code (`mail.rs`).
//!
//! Step for step as TS: the input, the caller's own checks, the member's rate limit
//! (`ratelimit:<scope>:<userId>` in Redis), then the code. Better Auth's own route limiter is not
//! involved (server calls skip it). The codes are stored plain, `<code>:<attempts>`, in
//! `verification` like the plugin (`storeOTP` default).
//!
//! Hands back to TS before anything is counted or written: input Zod would refuse (TS answers its
//! own 400), a non-ASCII email (JS lower-casing), the mobile app's token on the two Better Auth
//! change-email steps (Better Auth reads the cookie session; TS answers its own refusal), no Redis
//! for a limit, no platform email sender where a code must be sent (TS prints it in development or
//! refuses), an access token, no `SETTINGS_SECRET` for the delete, and a photo kept in a store's
//! file storage (deleting it needs the storage layer).
use axum::http::HeaderMap;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;

use super::{mail, store};
use crate::auth::Session;
use crate::procs::R;
use crate::rpc::{Out, RpcError, V};
use crate::AppState;

const PATHS: &[&str] = &["account.requestEmailChange", "account.confirmEmailChange", "account.sendDeletionCode", "account.deleteAccount"];

const HOUR: i64 = 60 * 60 * 1000;
/// Better Auth's OTP namespace the deletion code lives in (`DELETE_CODE_TYPE`).
const DELETE_CODE_TYPE: &str = "email-verification";

pub fn handles(path: &str) -> bool {
    PATHS.contains(&path)
}

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn dbe(e: tokio_postgres::Error) -> Out {
    crate::procs::db_err(e)
}

fn err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

fn internal(kind: &str, e: impl std::fmt::Display) -> Out {
    err("INTERNAL_SERVER_ERROR", 500, store::internal(kind, e))
}

pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Out {
    if let Some(why) = crate::step_up::refuse_all(path, &input) {
        return fb(why);
    }
    match run(st, path, headers, &input).await {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

async fn run(st: &AppState, path: &str, headers: &HeaderMap, input: &Value) -> R<V> {
    let (mut client, s) = session_of(st, headers).await?;
    match path {
        "account.requestEmailChange" => request_email_change(st, &client, &s, input).await,
        "account.confirmEmailChange" => confirm_email_change(st, &client, &s, input).await,
        "account.sendDeletionCode" => send_deletion_code(st, &mut client, &s).await,
        "account.deleteAccount" => delete_account(st, &mut client, &s, input).await,
        _ => Err(fb("not ported")),
    }
}

/// `protectedProcedure`: the cookie session or the mobile app's token; an access token is TS's
/// (as `ba::people`).
pub(super) async fn session_of(st: &AppState, headers: &HeaderMap) -> R<(deadpool_postgres::Object, Session)> {
    if let Some(a) = headers.get(axum::http::header::AUTHORIZATION) {
        let ok = a.to_str().ok().is_some_and(|v| {
            let mut p = v.split_whitespace();
            p.next().is_some_and(|b| b.eq_ignore_ascii_case("bearer")) && p.next().is_some_and(|t| t.starts_with("kmm_at_")) && p.next().is_none()
        });
        if !ok {
            return Err(fb("Authorization that is not the mobile app's token (TS)"));
        }
    }
    let client = st.pool.get().await.map_err(|e| fb(store::internal("pool", e)))?;
    let s = crate::auth::session(&client, headers, &st.secret, Utc::now()).await?;
    Ok((client, s))
}

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn bad_input(why: &str) -> Out {
    fb(format!("input: {why} (TS gives the Zod error)"))
}

/// `z.email().max(254)` on `input[key]` (no trim: zod checks the raw string).
fn zod_email(input: &Value, key: &str) -> R<String> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    match input.get(key) {
        Some(Value::String(s)) if super::routes::plain_email(s) && s.encode_utf16().count() <= 254 => Ok(s.clone()),
        _ => Err(bad_input(key)),
    }
}

/// `z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code')`.
fn otp_of(input: &Value) -> R<String> {
    let Some(Value::String(raw)) = input.get("otp") else { return Err(bad_input("otp")) };
    let t = js_trim(raw);
    if t.len() != 6 || !t.bytes().all(|b| b.is_ascii_digit()) {
        return Err(bad_input("otp"));
    }
    Ok(t.to_string())
}

/// JS `toLowerCase()` on an email: ASCII only here.
fn lower(email: &str) -> R<String> {
    if !email.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    Ok(email.to_ascii_lowercase())
}

fn is_mobile(s: &Session) -> bool {
    s.session_id.starts_with("mobile:")
}

fn production() -> bool {
    std::env::var("NODE_ENV").map(|v| v == "production").unwrap_or(false)
}

/// `limit(context, scope, userId, rule, message)`: refuses with "about N minute(s)" once used up.
async fn limit(st: &AppState, scope: &str, user_id: &str, max: i64, window_ms: i64, message: impl Fn(i64) -> String) -> R<()> {
    let rd = st.redis.as_ref().ok_or_else(|| fb("no REDIS_URL (rate limit)"))?;
    let key = format!("ratelimit:{scope}:{user_id}");
    match super::limit::sliding(rd, &key, max, window_ms).await.map_err(|e| fb(format!("rate limit: {e}")))? {
        None => Ok(()),
        Some(retry_ms) => {
            let secs = ((retry_ms + 999) / 1000).max(1);
            Err(err("TOO_MANY_REQUESTS", 429, message((secs + 59) / 60)))
        }
    }
}

/// `authRefusal`: Better Auth's own refusal message as a 400.
fn refusal(message: &str) -> Out {
    err("BAD_REQUEST", 400, message)
}

/// The email-otp plugin's error messages (`EMAIL_OTP_ERROR_CODES`).
fn otp_message(code: &str) -> &'static str {
    match code {
        "OTP_EXPIRED" => "OTP expired",
        "TOO_MANY_ATTEMPTS" => "Too many attempts",
        _ => "Invalid OTP",
    }
}

/// Split at the last `:` (`splitAtLastColon`).
fn split_last_colon(s: &str) -> (&str, &str) {
    match s.rfind(':') {
        Some(i) => (&s[..i], &s[i + 1..]),
        None => (s, ""),
    }
}

/// JS `parseInt(s || "0")`: None is NaN.
fn parse_attempts(s: &str) -> Option<i64> {
    let s = if s.is_empty() { "0" } else { s };
    let t = s.trim_start();
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    let n: i64 = digits.parse().ok()?;
    Some(if neg { -n } else { n })
}

/// `${n + 1}` for a parsed attempt count (NaN stays NaN).
fn next_attempt(used: Option<i64>) -> String {
    used.map(|u| (u + 1).to_string()).unwrap_or_else(|| "NaN".into())
}

/// better-auth `constantTimeEqual`: every byte compared, lengths folded in.
fn ct_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut c = (a.len() ^ b.len()) as u32;
    for i in 0..a.len().max(b.len()) {
        c |= (*a.get(i).unwrap_or(&0) ^ *b.get(i).unwrap_or(&0)) as u32;
    }
    c == 0
}

/// `atomicVerifyOTP` (change-email): the consume is the one gate; a wrong code is put back with
/// one more attempt counted and the same expiry. Ok(Err(code)) is the plugin's refusal.
async fn atomic_verify(db: &deadpool_postgres::Object, identifier: &str, otp: &str, now: DateTime<Utc>) -> R<Result<(), &'static str>> {
    if let Some((_, exp)) = store::find_verification(db, identifier, now).await.map_err(|e| internal("verification", e))? {
        if exp < now {
            store::delete_verification(db, identifier).await.map_err(|e| internal("verification", e))?;
            return Ok(Err("OTP_EXPIRED"));
        }
    }
    let Some((value, expires)) = store::consume_verification(db, identifier).await.map_err(|e| internal("verification", e))? else {
        return Ok(Err("INVALID_OTP"));
    };
    // `consumeVerificationValue`: an expired row is deleted and reads as none.
    if expires < now {
        return Ok(Err("INVALID_OTP"));
    }
    let (stored, attempts) = split_last_colon(&value);
    let used = parse_attempts(attempts);
    if used.is_some_and(|u| u >= 3) {
        return Ok(Err("TOO_MANY_ATTEMPTS"));
    }
    if !ct_eq(otp, stored) {
        db.execute(
            "insert into verification (id, identifier, value, expires_at, created_at, updated_at) values ($1, $2, $3, $4, $5, $5)",
            &[&store::gen_id(), &identifier, &format!("{stored}:{}", next_attempt(used)), &expires, &now],
        )
        .await
        .map_err(dbe)?;
        return Ok(Err("INVALID_OTP"));
    }
    Ok(Ok(()))
}

/// `maskEmail`: "asha.rao@gmail.com" → "a•••@gmail.com" (ASCII here).
fn mask_email(email: &str) -> String {
    match email.rfind('@') {
        Some(at) if at >= 1 => format!("{}•••{}", &email[..1], &email[at..]),
        _ => "•••".into(),
    }
}

// ---- change email ----

/// `account.requestEmailChange`: a code to the NEW address (Better Auth `requestEmailChangeEmailOTP`).
async fn request_email_change(st: &AppState, db: &deadpool_postgres::Object, s: &Session, input: &Value) -> R<V> {
    let raw = zod_email(input, "newEmail")?;
    let new_email = lower(js_trim(&raw))?;
    let old = lower(&s.email)?;
    if is_mobile(s) {
        return Err(fb("app session: Better Auth reads the cookie session (TS answers its refusal)"));
    }
    if new_email == old {
        return Err(refusal("That is already your email."));
    }
    if st.redis.is_none() {
        return Err(fb("no REDIS_URL (rate limit)"));
    }
    // No platform sender: TS prints the code (development) or refuses; it answers itself.
    let Some(platform) = mail::platform() else { return Err(fb("no platform email sender")) };
    limit(st, "member-email-code", &s.user_id, 5, HOUR, |m| format!("Too many codes asked for. Try again in about {m} minute(s).")).await?;

    let now = store::now_ms();
    let otp = store::random_string(6, b"0123456789");
    let identifier = format!("change-email-otp-{old}-{new_email}");
    store::create_verification(db, &identifier, &format!("{otp}:0"), now + Duration::minutes(10), now).await.map_err(|e| internal("verification", e))?;
    // Someone already signs in with it: no code goes out, and the answer does not say so.
    if store::find_user_by_email(db, &new_email).await.map_err(|e| internal("user", e))?.is_some() {
        store::delete_verification(db, &identifier).await.map_err(|e| internal("verification", e))?;
        return Ok(V::obj().set("sentTo", new_email).build());
    }
    // `sendOtp` (apps/admin/src/lib/auth.ts) throws when the provider refuses; the router turns
    // that Error into a 400 with its message.
    if !mail::send_account_email(platform, &new_email, "email_change_code", &[("__KSTORE__", platform.from_name.as_str()), ("__KCODE__", otp.as_str())]).await {
        return Err(refusal("Could not send the code. Try again in a minute."));
    }
    Ok(V::obj().set("sentTo", new_email).build())
}

/// `account.confirmEmailChange`: the code from the new inbox switches the sign-in email, then the
/// old address is told (best effort).
async fn confirm_email_change(st: &AppState, db: &deadpool_postgres::Object, s: &Session, input: &Value) -> R<V> {
    let raw = zod_email(input, "newEmail")?;
    let otp = otp_of(input)?;
    let new_email = lower(js_trim(&raw))?;
    let old = lower(&s.email)?;
    if is_mobile(s) {
        return Err(fb("app session: Better Auth reads the cookie session (TS answers its refusal)"));
    }
    limit(st, "member-email-confirm", &s.user_id, 10, HOUR, |m| format!("Too many tries. Try again in about {m} minute(s).")).await?;

    // changeEmailEmailOTP
    if new_email == old {
        return Err(refusal("Email is the same"));
    }
    let now = store::now_ms();
    if let Err(code) = atomic_verify(db, &format!("change-email-otp-{old}-{new_email}"), &otp, now).await? {
        return Err(refusal(otp_message(code)));
    }
    let Some(current) = store::find_user_by_email(db, &old).await.map_err(|e| internal("user", e))? else {
        return Err(refusal("User not found"));
    };
    if store::find_user_by_email(db, &new_email).await.map_err(|e| internal("user", e))?.is_some() {
        return Err(refusal("Email already in use"));
    }
    let id = current.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    db.execute(r#"update "user" set "email" = $2, "email_verified" = true, "updated_at" = $3 where "user"."id" = $1"#, &[&id, &new_email, &store::now_ms()])
        .await
        .map_err(dbe)?;
    // `deliverPlatformEmailChanged`: never thrown, only logged.
    match mail::platform() {
        Some(p) => {
            let masked = mask_email(&new_email);
            if !mail::send_account_email(p, &s.email, "email_changed", &[("__KSTORE__", p.from_name.as_str()), ("__KNEW__", masked.as_str())]).await {
                eprintln!("account: email-changed notice not sent (refused) for {}", s.user_id);
            }
        }
        None => eprintln!("account: email-changed notice not sent (no_transport) for {}", s.user_id),
    }
    Ok(V::obj().set("email", new_email).build())
}

// ---- delete my account ----

/// `ownedStoreNames`.
async fn owned_names(client: &mut deadpool_postgres::Object, user_id: &str) -> R<Vec<String>> {
    let tx = client.transaction().await.map_err(dbe)?;
    let names = super::people::member_stores(&tx, user_id).await?.into_iter().filter(|x| x.2).map(|x| x.0.get::<_, String>(1)).collect();
    tx.commit().await.map_err(dbe)?;
    Ok(names)
}

/// `ownsStores`: a store always keeps its owner.
fn owns_stores(names: &[String]) -> Out {
    let it = if names.len() == 1 { "it" } else { "them" };
    err("FORBIDDEN", 403, format!("You own {}. Hand {it} over or close {it} before deleting your account.", names.join(", ")))
}

/// `account.sendDeletionCode`: a 6-digit code to the sign-in email, refused while they own a store.
async fn send_deletion_code(st: &AppState, client: &mut deadpool_postgres::Object, s: &Session) -> R<V> {
    let email = lower(&s.email)?;
    let owned = owned_names(client, &s.user_id).await?;
    if !owned.is_empty() {
        return Err(owns_stores(&owned));
    }
    if st.redis.is_none() {
        return Err(fb("no REDIS_URL (rate limit)"));
    }
    let Some(platform) = mail::platform() else { return Err(fb("no platform email sender")) };
    limit(st, "member-delete-code", &s.user_id, 3, HOUR, |m| format!("Too many codes asked for. Try again in about {m} minute(s).")).await?;
    // createVerificationOTP
    let now = store::now_ms();
    let otp = store::random_string(6, b"0123456789");
    store::create_verification(&*client, &format!("{DELETE_CODE_TYPE}-otp-{email}"), &format!("{otp}:0"), now + Duration::minutes(10), now)
        .await
        .map_err(|e| internal("verification", e))?;
    let sent = mail::send_account_email(platform, &s.email, "account_deletion_code", &[("__KSTORE__", platform.from_name.as_str()), ("__KCODE__", otp.as_str())]).await;
    if !sent {
        if production() {
            return Err(err("INTERNAL_SERVER_ERROR", 500, "Could not send the code. Try again in a minute."));
        }
        // TS prints the code here outside production; Rust never writes a code to its log (a
        // server missing NODE_ENV=production must not leak one). The answer is the same.
        eprintln!("account: deletion code email not sent for {}", s.user_id);
    }
    Ok(V::obj().set("sentTo", s.email.clone()).build())
}

/// `avatarKeyIn`: a photo kept in a store's own file storage.
fn avatar_key_in(url: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"stores/[^/?#]+/avatars/[^/?#]+/[^/?#]+\.webp").expect("avatar regex")).is_match(url)
}

/// `checkVerificationOTP` (not consumed on success, like the plugin). Ok(Err(message)).
async fn check_verification(db: &deadpool_postgres::Object, email: &str, otp: &str, now: DateTime<Utc>) -> R<Result<(), &'static str>> {
    if !super::routes::plain_email(email) {
        return Ok(Err("Invalid email"));
    }
    let identifier = format!("{DELETE_CODE_TYPE}-otp-{email}");
    let Some((value, exp)) = store::find_verification(db, &identifier, now).await.map_err(|e| internal("verification", e))? else {
        return Ok(Err(otp_message("INVALID_OTP")));
    };
    if exp < now {
        store::delete_verification(db, &identifier).await.map_err(|e| internal("verification", e))?;
        return Ok(Err(otp_message("OTP_EXPIRED")));
    }
    let (stored, attempts) = split_last_colon(&value);
    if !attempts.is_empty() && parse_attempts(attempts).is_some_and(|n| n >= 3) {
        store::delete_verification(db, &identifier).await.map_err(|e| internal("verification", e))?;
        return Ok(Err(otp_message("TOO_MANY_ATTEMPTS")));
    }
    if !ct_eq(otp, stored) {
        // updateVerificationByIdentifier: every row of the identifier.
        db.execute(
            "update verification set value = $2, updated_at = $3 where identifier = $1",
            &[&identifier, &format!("{stored}:{}", next_attempt(parse_attempts(attempts))), &now],
        )
        .await
        .map_err(dbe)?;
        return Ok(Err(otp_message("INVALID_OTP")));
    }
    if store::find_user_by_email(db, email).await.map_err(|e| internal("user", e))?.is_none() {
        return Ok(Err("User not found"));
    }
    Ok(Ok(()))
}

/// `account.deleteAccount`: their email typed out and the code; every staff row goes, then the
/// user (sessions, passkeys and memberships cascade).
async fn delete_account(st: &AppState, client: &mut deadpool_postgres::Object, s: &Session, input: &Value) -> R<V> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    // email: z.string().trim().max(254)
    let typed = match input.get("email") {
        Some(Value::String(e)) => {
            let t = js_trim(e);
            if t.encode_utf16().count() > 254 {
                return Err(bad_input("email"));
            }
            t.to_string()
        }
        _ => return Err(bad_input("email")),
    };
    let otp = otp_of(input)?;
    let email = lower(&s.email)?;
    if lower(&typed)? != email {
        return Err(refusal("Type your sign-in email exactly."));
    }
    let owned = owned_names(client, &s.user_id).await?;
    if !owned.is_empty() {
        return Err(owns_stores(&owned));
    }
    // Everything the delete needs, checked before the code is (a hand back after would count an
    // attempt twice).
    if st.keys.current.is_none() {
        return Err(fb("no SETTINGS_SECRET in api-rs"));
    }
    let image: Option<String> = client
        .query_opt(r#"select "image" from "user" where "user"."id" = $1"#, &[&s.user_id])
        .await
        .map_err(dbe)?
        .and_then(|r| r.get(0));
    if image.as_deref().is_some_and(avatar_key_in) {
        return Err(fb("the photo lives in the store's storage (deleting it needs the storage layer)"));
    }
    let now = store::now_ms();
    if let Err(message) = check_verification(client, &email, &otp, now).await? {
        return Err(refusal(message));
    }
    // deleteMemberAccount: the staff row in each store (under that store's scope), then the user.
    let orgs: Vec<String> = client
        .query(r#"select "organization_id" from "member" where "member"."user_id" = $1"#, &[&s.user_id])
        .await
        .map_err(dbe)?
        .iter()
        .map(|r| r.get(0))
        .collect();
    for org in orgs {
        let sid: Option<String> = client.query_one("select resolve_store_for_organization($1)::text", &[&org]).await.map_err(dbe)?.get(0);
        let Some(sid) = sid else { continue };
        let tx = client.transaction().await.map_err(dbe)?;
        tx.query("select set_config('app.store_id', $1, true)", &[&sid]).await.map_err(dbe)?;
        tx.execute(r#"delete from "store_member" where ("store_member"."store_id" = $1::text::uuid and "store_member"."user_id" = $2)"#, &[&sid, &s.user_id])
            .await
            .map_err(dbe)?;
        tx.commit().await.map_err(dbe)?;
    }
    client.execute(r#"delete from "user" where "user"."id" = $1"#, &[&s.user_id]).await.map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_emails() {
        assert_eq!(mask_email("asha.rao@gmail.com"), "a•••@gmail.com");
        assert_eq!(mask_email("@x.test"), "•••");
        assert_eq!(mask_email("nope"), "•••");
        assert_eq!(mask_email("a@b@c.test"), "a•••@c.test");
    }

    #[test]
    fn attempts_like_parse_int() {
        assert_eq!(parse_attempts(""), Some(0));
        assert_eq!(parse_attempts("2"), Some(2));
        assert_eq!(parse_attempts("3x"), Some(3));
        assert_eq!(parse_attempts("x"), None);
        assert_eq!(next_attempt(None), "NaN");
        assert_eq!(next_attempt(Some(1)), "2");
        assert_eq!(split_last_colon("123456:0"), ("123456", "0"));
        assert_eq!(split_last_colon("a:b:1"), ("a:b", "1"));
    }

    #[test]
    fn inputs() {
        assert!(zod_email(&serde_json::json!({ "newEmail": "a@example.test" }), "newEmail").is_ok());
        assert!(zod_email(&serde_json::json!({ "newEmail": " a@example.test" }), "newEmail").is_err());
        assert!(otp_of(&serde_json::json!({ "otp": " 012345 " })).is_ok());
        assert!(otp_of(&serde_json::json!({ "otp": "01234" })).is_err());
        assert!(otp_of(&serde_json::json!({ "otp": "٠١٢٣٤٥" })).is_err());
        assert!(ct_eq("123456", "123456") && !ct_eq("123456", "123457") && !ct_eq("12345", "123456"));
    }
}
