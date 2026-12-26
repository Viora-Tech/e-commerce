//! Creating your own store, the calls around it (packages/api/src/routers/onboarding.ts):
//! `onboarding.start`, `onboarding.slugAvailability` and `onboarding.joinWaitlist`, with core's
//! `checkSignupGate`, `userOwnsAStore`, `unfinishedStore`, `checkSlugAvailability` and
//! `joinSignupWaitlist` (packages/core/src/onboarding). `onboarding.create` stays on TS (it makes
//! the store, the organization through Better Auth and the platform route).
//!
//! `protectedProcedure`: the cookie session or the mobile app's token (`account_more::session_of`).
//! Hands back to TS: input Zod would refuse (TS answers its own 400), non-ASCII text that JS would
//! lower-case, an env value `loadEnv` would refuse (TS answers 500), no Redis for the waitlist
//! limit (TS falls back to an in-process limiter), a session email the waitlist schema refuses.
use axum::http::HeaderMap;
use chrono::Utc;
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::account_more::session_of;
use super::store;
use crate::procs::R;
use crate::rpc::{Out, RpcError, V};
use crate::AppState;

const PATHS: &[&str] = &["onboarding.start", "onboarding.slugAvailability", "onboarding.joinWaitlist", "onboarding.create"];

/// `WAITLIST_RULE`: 5 an hour, per person and per IP.
const WAITLIST_MAX: i64 = 5;
const WAITLIST_WINDOW_MS: i64 = 60 * 60 * 1000;

pub fn handles(path: &str) -> bool {
    PATHS.contains(&path)
}

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn dbe(e: tokio_postgres::Error) -> Out {
    crate::procs::db_err(e)
}

fn bad_input(why: &str) -> Out {
    fb(format!("input: {why} (TS gives the Zod error)"))
}

pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Out {
    if let Some(why) = crate::step_up::refuse(path, &input) {
        return fb(why);
    }
    match run(st, path, headers, &input).await {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

async fn run(st: &AppState, path: &str, headers: &HeaderMap, input: &Value) -> R<V> {
    match path {
        // The input is parsed before the handler runs, so a bad one never reaches the session's
        // reads; the session itself is checked first by the procedure's middleware.
        "onboarding.slugAvailability" => {
            let (client, _s) = session_of(st, headers).await?;
            let slug = slug_input(input)?;
            slug_availability(&client, &slug).await
        }
        "onboarding.start" => {
            let (mut client, s) = session_of(st, headers).await?;
            start(&mut client, &s).await
        }
        "onboarding.joinWaitlist" => {
            let (client, s) = session_of(st, headers).await?;
            join_waitlist(st, &client, &s, headers, input).await
        }
        "onboarding.create" => {
            let (client, s) = session_of(st, headers).await?;
            create_refusals(&client, &s, input).await
        }
        _ => Err(fb("not ported")),
    }
}

// ---- onboarding.create (refusals only) --------------------------------------------------------

/// `onboarding.create` up to its first write: the signup gate's 403 and `createStore`'s address
/// refusals (no invite to consume). Everything that would make the store (Better Auth's
/// organization, the store row, roles, theme, market, shipping, plan, apps, the platform route,
/// the active organization) hands back to TS, as does an invite (consumed, then released on a
/// refusal) and a `profile` (BusinessProfileSchema stays in TS).
async fn create_refusals(client: &tokio_postgres::Client, s: &crate::auth::Session, input: &Value) -> R<V> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    if input.get("profile").is_some() {
        return Err(fb("onboarding.create with a profile (BusinessProfileSchema in TS)"));
    }
    let Some(Value::String(raw_name)) = input.get("name") else { return Err(bad_input("name")) };
    let name = js_trim(raw_name);
    let n = name.encode_utf16().count();
    if n == 0 || n > 120 {
        return Err(bad_input("name"));
    }
    let slug = slug_input(input)?;
    let owns = owns_a_store(client, &s.user_id).await?;
    let mode = signup_mode()?;
    if !(owns || mode == "open") {
        if signup_allowed(client, &s.email, owns).await? {
            return Err(fb("onboarding.create: consumes the signup invite"));
        }
        return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Signups are invite-only for now")));
    }
    let refuse = |code: &'static str, msg: String| Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(serde_json::json!({ "code": code })));
    match slug_format_problem(&slug) {
        Some("reserved") => return Err(refuse("SLUG_RESERVED", "That store address is reserved".into())),
        Some(_) => return Err(refuse("SLUG_INVALID", "Store address should be 3-40 lower-case letters, numbers or hyphens".into())),
        None => {}
    }
    Err(fb("onboarding.create: makes the store (Better Auth organization, seeding, platform route)"))
}

// ---- env --------------------------------------------------------------------------------------

/// `withoutBlanks`: a blank value is treated as unset.
fn env_set(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

/// `env().MERCHANT_SIGNUP_MODE`: `invite` | `open`, default `open`.
fn signup_mode() -> R<&'static str> {
    match env_set("MERCHANT_SIGNUP_MODE").as_deref() {
        None | Some("open") => Ok("open"),
        Some("invite") => Ok("invite"),
        Some(_) => Err(fb("Invalid environment: MERCHANT_SIGNUP_MODE (TS answers 500)")),
    }
}

/// `env().PLATFORM_STORE_DOMAIN`, default `waimers.store`.
fn platform_domain() -> String {
    env_set("PLATFORM_STORE_DOMAIN").unwrap_or_else(|| "waimers.store".into())
}

// ---- the signup gate --------------------------------------------------------------------------

/// `isOwnerRole`: a Better Auth role list that includes `owner`.
fn is_owner_role(role: &str) -> bool {
    role.split(',').any(|r| r.trim() == "owner")
}

/// `userOwnsAStore`.
async fn owns_a_store(client: &tokio_postgres::Client, user_id: &str) -> R<bool> {
    let rows = client.query(r#"select "role" from "member" where "member"."user_id" = $1"#, &[&user_id]).await.map_err(dbe)?;
    Ok(rows.iter().any(|r| is_owner_role(&r.get::<_, String>(0))))
}

/// `checkSignupGate(...).allowed` (the invite itself is only used by `create`).
async fn signup_allowed(client: &tokio_postgres::Client, email: &str, owns: bool) -> R<bool> {
    // `env()` is read (and checked) before the gate looks at anything.
    let mode = signup_mode()?;
    if owns || mode == "open" {
        return Ok(true);
    }
    // `findLiveSignupInvite`: the first unused row for the email, then its expiry.
    if !email.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let norm = js_trim(email).to_ascii_lowercase();
    let row = client
        .query_opt(r#"select "expires_at" from "signup_invite" where ("signup_invite"."email" = $1 and "signup_invite"."used_at" is null)"#, &[&norm])
        .await
        .map_err(dbe)?;
    Ok(row.is_some_and(|r| r.get::<_, chrono::DateTime<Utc>>(0).timestamp_millis() > Utc::now().timestamp_millis()))
}

/// `deterministicStoreId`: the store id `createStore` derives from the owner and the address.
fn deterministic_store_id(owner: &str, slug: &str) -> String {
    let hex: String = Sha256::digest(format!("store:{owner}:{slug}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// `unfinishedStore`: the organization's store when this user owns it and its setup never
/// finished (no theme yet), with the name and address to finish it under.
async fn unfinished_store(client: &mut deadpool_postgres::Object, org: &str, user_id: &str) -> R<V> {
    let row = client
        .query_opt(
            r#"select m.role, resolve_store_for_organization($1)::text as store_id from member m where m.organization_id = $1 and m.user_id = $2 limit 1"#,
            &[&org, &user_id],
        )
        .await
        .map_err(dbe)?;
    let Some(row) = row else { return Ok(V::Null) };
    let role: String = row.get(0);
    let store_id: Option<String> = row.get(1);
    let Some(store_id) = store_id else { return Ok(V::Null) };
    if !is_owner_role(&role) {
        return Ok(V::Null);
    }
    let tx = client.transaction().await.map_err(dbe)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id]).await.map_err(dbe)?;
    let st = tx.query_opt(r#"select "name", "slug" from "store" where "store"."id" = $1::text::uuid"#, &[&store_id]).await.map_err(dbe)?;
    let themed = tx.query_opt(r#"select "id" from "theme" where "theme"."store_id" = $1::text::uuid limit 1"#, &[&store_id]).await.map_err(dbe)?;
    tx.commit().await.map_err(dbe)?;
    let Some(st) = st else { return Ok(V::Null) };
    if themed.is_some() {
        return Ok(V::Null);
    }
    let (name, slug): (String, String) = (st.get(0), st.get(1));
    if deterministic_store_id(user_id, &slug) != store_id {
        return Ok(V::Null);
    }
    Ok(V::obj().set("name", name).set("slug", slug).build())
}

/// `onboarding.start`: may this person create a store, the platform's store domain, and the
/// unfinished store to resume in the active organization.
async fn start(client: &mut deadpool_postgres::Object, s: &crate::auth::Session) -> R<V> {
    let owns = owns_a_store(client, &s.user_id).await?;
    let allowed = signup_allowed(client, &s.email, owns).await?;
    let resume = match (allowed, s.active_organization_id.as_deref()) {
        (true, Some(org)) if !org.is_empty() => unfinished_store(client, org, &s.user_id).await?,
        _ => V::Null,
    };
    Ok(V::obj()
        .set("allowed", allowed)
        .set("platformDomain", platform_domain())
        .set("name", s.name.clone())
        .set("email", s.email.clone())
        .set("resume", resume)
        .build())
}

// ---- slug availability ------------------------------------------------------------------------

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `z.object({ slug: z.string().trim().toLowerCase().min(1).max(60) })`.
fn slug_input(input: &Value) -> R<String> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let Some(Value::String(raw)) = input.get("slug") else { return Err(bad_input("slug")) };
    let t = js_trim(raw);
    if !t.is_ascii() {
        return Err(fb("non-ASCII slug (JS lower-casing)"));
    }
    if t.is_empty() || t.len() > 60 {
        return Err(bad_input("slug"));
    }
    Ok(t.to_ascii_lowercase())
}

/// `RESERVED_STORE_SLUGS` (slug-format.ts).
const RESERVED: &[&str] = &[
    "admin", "api", "www", "app", "mail", "shop", "store", "help", "support", "docs", "status", "cdn", "assets", "static", "dev", "staging", "platform", "blog", "about", "billing",
    "account", "accounts", "login", "signup", "onboarding", "waitlist", "localhost", "test", "null", "undefined", "worker", "shops", "errors", "dokploy", "panel", "maus", "umami",
    "analytics", "track", "metrics", "grafana", "smtp", "imap", "pop", "ns1", "ns2", "mx", "email", "webhooks", "hooks", "auth", "sso", "id", "cloud", "files", "media", "images", "img",
    "s3", "r2", "backup", "admin-new", "shop-new", "dashboard", "console", "portal", "my", "go", "link", "links", "l", "cdn2",
];

/// `slugFormatProblem` (the slug is ASCII here).
fn slug_format_problem(slug: &str) -> Option<&'static str> {
    if slug.len() < 3 {
        return Some("too_short");
    }
    if slug.len() > 40 {
        return Some("too_long");
    }
    // /^[a-z0-9]+(-[a-z0-9]+)*$/
    let ok = slug.split('-').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()));
    if !ok {
        return Some("invalid_chars");
    }
    if RESERVED.contains(&slug) {
        return Some("reserved");
    }
    None
}

/// `checkSlugAvailability`: format, reserved words, then `store_slug_taken`.
async fn slug_availability(client: &tokio_postgres::Client, slug: &str) -> R<V> {
    let answer = |available: bool, problem: Option<&str>| {
        V::obj().set("available", available).set("problem", problem.map(V::from).unwrap_or(V::Null)).build()
    };
    if let Some(p) = slug_format_problem(slug) {
        return Ok(answer(false, Some(p)));
    }
    let taken: Option<bool> = client.query_one("select store_slug_taken($1) as taken", &[&slug]).await.map_err(dbe)?.get(0);
    Ok(if taken.unwrap_or(false) { answer(false, Some("taken")) } else { answer(true, None) })
}

// ---- waitlist ---------------------------------------------------------------------------------

/// `WaitlistEntrySchema` without the email's own value (TS replaces it by the session's, but the
/// typed one must still pass): (phone, sells).
fn waitlist_input(input: &Value) -> R<(String, String)> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let Some(Value::String(email)) = input.get("email") else { return Err(bad_input("email")) };
    waitlist_email(email).map_err(|_| bad_input("email"))?;
    let Some(Value::String(phone)) = input.get("phone") else { return Err(bad_input("phone")) };
    let phone = js_trim(phone);
    if !phone_ok(phone) {
        return Err(bad_input("phone"));
    }
    let Some(Value::String(sells)) = input.get("sells") else { return Err(bad_input("sells")) };
    let sells = js_trim(sells);
    let n = sells.encode_utf16().count();
    if !(2..=300).contains(&n) {
        return Err(bad_input("sells"));
    }
    Ok((phone.to_string(), sells.to_string()))
}

/// `z.string().trim().toLowerCase().pipe(z.email())`; Err(Some(..)) hands back (non-ASCII).
fn waitlist_email(raw: &str) -> Result<String, Out> {
    let t = js_trim(raw);
    if !t.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let lower = t.to_ascii_lowercase();
    if super::routes::plain_email(&lower) {
        Ok(lower)
    } else {
        Err(bad_input("email"))
    }
}

/// /^\+?[0-9 -]{8,16}$/
fn phone_ok(p: &str) -> bool {
    let rest = p.strip_prefix('+').unwrap_or(p);
    let ok = |s: &str| (8..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || b == b' ' || b == b'-');
    // The `+` is optional, so a leading `+` may also not be taken (it is not in the class, so
    // only the stripped form can match).
    ok(rest)
}

/// `clientIp(context.headers)`: `cf-connecting-ip` when `TRUSTED_PROXY=cloudflare`, else
/// `unknown` (an oRPC call carries no peer address).
fn client_ip(headers: &HeaderMap) -> String {
    let cloudflare = std::env::var("TRUSTED_PROXY").is_ok_and(|v| v.trim().eq_ignore_ascii_case("cloudflare"));
    let cf = if cloudflare { super::limit::clean_address(headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok())) } else { None };
    cf.unwrap_or_else(|| "unknown".into())
}

/// `onboarding.joinWaitlist`: rate limited per person then per IP, then the signed-in email's
/// entry is added or refreshed.
async fn join_waitlist(st: &AppState, client: &tokio_postgres::Client, s: &crate::auth::Session, headers: &HeaderMap, input: &Value) -> R<V> {
    let (phone, sells) = waitlist_input(input)?;
    // `joinSignupWaitlist` parses the entry again with the session's email: a refusal there is a
    // ZodError (TS answers 500), so hand back before anything is counted.
    let email = waitlist_email(&s.email).map_err(|_| fb("session email the waitlist schema refuses (TS answers 500)"))?;
    let rd = st.redis.as_ref().ok_or_else(|| fb("no REDIS_URL (waitlist limit; TS uses its in-process limiter)"))?;
    let ip = client_ip(headers);
    for key in [s.user_id.as_str(), ip.as_str()] {
        let k = format!("ratelimit:signup-waitlist:{key}");
        if let Some(retry_ms) = super::limit::sliding(rd, &k, WAITLIST_MAX, WAITLIST_WINDOW_MS).await.map_err(|e| fb(store::internal("waitlist limit", e)))? {
            let secs = ((retry_ms + 999) / 1000).max(1);
            return Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many tries. Try again in about {} minute(s).", (secs + 59) / 60))));
        }
    }
    client
        .execute(
            &format!(
                // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
                r#"insert into "signup_waitlist" ("id", "email", "phone", "sells", "user_id", "invited_at", "created_at", "updated_at") values ({}, $1, $2, $3, $4, default, default, default) on conflict ("email") do update set "phone" = $2, "sells" = $3, "user_id" = coalesce(excluded.user_id, "signup_waitlist"."user_id"), "updated_at" = $5"#,
                crate::procs::writes::NEW_ID_SQL
            ),
            &[&email, &phone, &sells, &s.user_id, &Utc::now()],
        )
        .await
        .map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_rules() {
        assert_eq!(slug_format_problem("ab"), Some("too_short"));
        assert_eq!(slug_format_problem(&"a".repeat(41)), Some("too_long"));
        assert_eq!(slug_format_problem("a--b"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("-ab"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("ab-"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("a_b"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("admin"), Some("reserved"));
        assert_eq!(slug_format_problem("cdn2"), Some("reserved"));
        assert_eq!(slug_format_problem("my-shop-2"), None);
    }

    #[test]
    fn slug_input_trims_and_lowers() {
        assert_eq!(slug_input(&serde_json::json!({ "slug": "  My-Shop " })).ok(), Some("my-shop".to_string()));
        assert!(slug_input(&serde_json::json!({ "slug": "   " })).is_err());
        assert!(slug_input(&serde_json::json!({ "slug": "a".repeat(61) })).is_err());
    }

    #[test]
    fn phone_shapes() {
        assert!(phone_ok("+91 98765-43210"));
        assert!(phone_ok("98765432"));
        assert!(!phone_ok("9876543"));
        assert!(!phone_ok("++98765432"));
        assert!(!phone_ok("98765a432"));
        assert!(!phone_ok("12345678901234567"));
    }

    #[test]
    fn store_id_like_create_store() {
        let id = deterministic_store_id("u1", "shop");
        assert_eq!(id.len(), 36);
        assert_eq!(id.matches('-').count(), 4);
    }

    #[test]
    fn owner_roles() {
        assert!(is_owner_role("owner"));
        assert!(is_owner_role("admin, owner"));
        assert!(!is_owner_role("member"));
    }
}
