//! Session-only procedures (`protectedProcedure` / `base`, no store scope): `me`, the account
//! pages (packages/api/src/routers/account.ts + services/account.service.ts), the invitation
//! preview (routers/invitations.ts) and the mobile app's token calls (routers/mobile-auth.ts +
//! packages/auth/src/mobile-tokens.ts + packages/core/src/push/mobile-devices.ts).
//!
//! `main.rs` `run()` sends these here before the store table. Each call runs in one transaction;
//! store tables are read after `set_config('app.store_id', …)` like `withStore`.
//!
//! Hands back to TS (writes nothing first): an access token (`Authorization` that is not the
//! mobile app's), Better Auth calls a mobile session cannot make (TS answers its own error),
//! `account.sessions` on a session older than Better Auth's `freshAge` (TS answers 500), any
//! rate limit without Redis, and the odd shapes noted at each call.
use axum::http::HeaderMap;
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio_postgres::Row;

use super::store;
use crate::auth::Session;
use crate::procs::R;
use crate::rpc::{Out, RpcError, V};
use crate::AppState;

type Tx<'a> = deadpool_postgres::Transaction<'a>;

const PATHS: &[&str] = &[
    "me",
    "account.profile",
    "account.updateProfile",
    "account.stores",
    "account.storesWithApp",
    "account.leaveStore",
    "account.security",
    "account.sessions",
    "account.revokeSession",
    "account.revokeOtherSessions",
    "account.deletion",
    "invitations.preview",
    "mobileAuth.refresh",
    "mobileAuth.signOut",
    "mobileAuth.registerPushToken",
    "mobileAuth.removePushToken",
    "mobileAuth.pushSettings",
    "mobileAuth.savePushSettings",
    "mobileAuth.stores",
    "mobileAuth.switchStore",
];

/// True for a path this module answers.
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

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn bad_input(why: &str) -> Out {
    fb(format!("input: {why} (TS gives the Zod error)"))
}

/// `pathOf` → outcome. Only called for [`handles`] paths.
pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Out {
    if let Some(why) = crate::step_up::refuse(path, &input) {
        return fb(why);
    }
    let r = match path {
        "invitations.preview" => preview(st, &input).await,
        "mobileAuth.refresh" => refresh(st, headers, &input).await,
        _ => signed_in(st, path, headers, &input).await,
    };
    match r {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

/// `protectedProcedure`: the cookie session or the mobile app's token; an access token is TS's.
async fn signed_in(st: &AppState, path: &str, headers: &HeaderMap, input: &Value) -> R<V> {
    if let Some(a) = headers.get(axum::http::header::AUTHORIZATION) {
        let ok = a.to_str().ok().is_some_and(|v| {
            let mut p = v.split_whitespace();
            p.next().is_some_and(|b| b.eq_ignore_ascii_case("bearer")) && p.next().is_some_and(|t| t.starts_with("kmm_at_")) && p.next().is_none()
        });
        if !ok {
            return Err(fb("Authorization that is not the mobile app's token (TS)"));
        }
    }
    let mut client = st.pool.get().await.map_err(|e| fb(store::internal("pool", e)))?;
    let now = store::now_ms();
    let s = crate::auth::session(&client, headers, &st.secret, Utc::now()).await?;
    let tx = client.transaction().await.map_err(dbe)?;
    let out = match path {
        "me" => Ok(me(&s)),
        "account.profile" => profile(&tx, &s).await,
        "account.updateProfile" => update_profile(&tx, &s, input, now).await,
        "account.stores" => stores(&tx, &s).await,
        "account.storesWithApp" => stores_with_app(&tx, &s, input).await,
        "account.leaveStore" => leave_store(&tx, &s, input, now).await,
        "account.security" => security(&tx, &s).await,
        "account.sessions" => sessions(&tx, &s, now).await,
        "account.revokeSession" => revoke_session(&tx, &s, input).await,
        "account.revokeOtherSessions" => revoke_other_sessions(&tx, &s, now).await,
        "account.deletion" => deletion(&tx, &s).await,
        "mobileAuth.signOut" => sign_out(&tx, &s, now).await,
        "mobileAuth.registerPushToken" => register_push(&tx, &s, input, now).await,
        "mobileAuth.removePushToken" => remove_push(&tx, &s, now).await,
        "mobileAuth.pushSettings" => push_settings(&tx, &s).await,
        "mobileAuth.savePushSettings" => save_push_settings(&tx, &s, input, now).await,
        "mobileAuth.stores" => mobile_stores_out(&tx, &s).await,
        "mobileAuth.switchStore" => switch_store(&tx, &s, input).await,
        _ => Err(fb("not ported")),
    }?;
    tx.commit().await.map_err(dbe)?;
    Ok(out)
}

fn is_mobile(s: &Session) -> bool {
    s.session_id.starts_with("mobile:")
}

/// Better Auth's own endpoints read the cookie session; the app's token is refused there (TS).
fn cookie_only(s: &Session) -> R<()> {
    if is_mobile(s) {
        return Err(fb("app session: Better Auth reads the cookie session (TS answers its error)"));
    }
    Ok(())
}

/// `withStore`: store tables are read under that store's RLS scope.
async fn in_store(tx: &Tx<'_>, store_id: &str) -> R<()> {
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id]).await.map_err(dbe)?;
    Ok(())
}

/// An object input with a string key `k` (JS length `min..=max`), as `z.string().min().max()`.
fn str_key(input: &Value, k: &str, min: usize, max: usize) -> R<String> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    match input.get(k) {
        Some(Value::String(s)) if (min..=max).contains(&s.encode_utf16().count()) => Ok(s.clone()),
        _ => Err(bad_input(k)),
    }
}

// ---- me / profile ----

fn me(s: &Session) -> V {
    V::obj()
        .set("user", V::obj().set("id", s.user_id.clone()).set("email", s.email.clone()).set("name", s.name.clone()).build())
        .set("activeOrganizationId", s.active_organization_id.clone().map(V::S).unwrap_or(V::Null))
        .set("sessionId", s.session_id.clone())
        .build()
}

fn opt_s(v: Option<String>) -> V {
    v.map(V::S).unwrap_or(V::Null)
}

/// `memberProfile`.
async fn member_profile(tx: &Tx<'_>, user_id: &str) -> R<Option<V>> {
    let row = tx.query_opt(r#"select "id", "name", "email", "image", "phone" from "user" where "user"."id" = $1"#, &[&user_id]).await.map_err(dbe)?;
    Ok(row.map(|r| {
        V::obj()
            .set("id", r.get::<_, String>(0))
            .set("name", r.get::<_, String>(1))
            .set("email", r.get::<_, String>(2))
            .set("image", opt_s(r.get(3)))
            .set("phone", opt_s(r.get(4)))
            .build()
    }))
}

async fn profile(tx: &Tx<'_>, s: &Session) -> R<V> {
    member_profile(tx, &s.user_id).await?.ok_or_else(|| err("NOT_FOUND", 404, "Account not found"))
}

/// `normaliseMemberPhone`: E.164, '' for blank, None when it is not a number.
fn normalise_phone(raw: &str) -> Option<String> {
    let t = js_trim(raw);
    if t.is_empty() {
        return Some(String::new());
    }
    // /[^\d\s()+.-]/: \d is ASCII, \s is JS white space.
    if t.chars().any(|c| !(c.is_ascii_digit() || c.is_whitespace() || c == '\u{feff}' || "()+.-".contains(c))) {
        return None;
    }
    let digits: String = t.chars().filter(|c| c.is_ascii_digit()).collect();
    let indian = |local: &str| -> Option<String> {
        let b = local.as_bytes();
        (b.len() == 10 && (b'6'..=b'9').contains(&b[0])).then(|| format!("+91{local}"))
    };
    if t.starts_with('+') {
        if let Some(rest) = digits.strip_prefix("91") {
            return indian(rest);
        }
        return ((8..=15).contains(&digits.len()) && !digits.starts_with('0')).then(|| format!("+{digits}"));
    }
    match digits.len() {
        10 => indian(&digits),
        11 if digits.starts_with('0') => indian(&digits[1..]),
        12 if digits.starts_with("91") => indian(&digits[2..]),
        _ => None,
    }
}

/// `account.updateProfile` (`MemberProfileInputSchema`): only ever the caller's own row.
async fn update_profile(tx: &Tx<'_>, s: &Session, input: &Value, now: DateTime<Utc>) -> R<V> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let name = match input.get("name") {
        Some(Value::String(n)) => {
            let t = js_trim(n);
            if !(1..=80).contains(&t.encode_utf16().count()) {
                return Err(bad_input("name"));
            }
            t.to_string()
        }
        _ => return Err(bad_input("name")),
    };
    let phone = match input.get("phone") {
        Some(Value::String(p)) if p.encode_utf16().count() <= 32 => match normalise_phone(p) {
            None => return Err(bad_input("phone")),
            Some(x) if x.is_empty() => None,
            Some(x) => Some(x),
        },
        _ => return Err(bad_input("phone")),
    };
    tx.execute(r#"update "user" set "name" = $2, "phone" = $3, "updated_at" = $4 where "user"."id" = $1"#, &[&s.user_id, &name, &phone, &now]).await.map_err(dbe)?;
    Ok(member_profile(tx, &s.user_id).await?.unwrap_or(V::Null))
}

// ---- stores ----

struct Membership {
    org: String,
    role: String,
}

/// `storeAccess`: the store id and the member's store role (name, owner) in its RLS scope.
async fn store_access(tx: &Tx<'_>, org: &str, user_id: &str) -> R<(Option<String>, Option<(String, bool)>)> {
    let sid: Option<String> = tx.query_one("select resolve_store_for_organization($1)::text", &[&org]).await.map_err(dbe)?.get(0);
    let Some(sid) = sid else { return Ok((None, None)) };
    in_store(tx, &sid).await?;
    let row = tx
        .query_opt(
            r#"select "role"."name", "role"."slug" from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" where ("store_member"."store_id" = $1::text::uuid and "store_member"."user_id" = $2)"#,
            &[&sid, &user_id],
        )
        .await
        .map_err(dbe)?;
    Ok((Some(sid), row.map(|r| (r.get::<_, String>(0), r.get::<_, String>(1) == "owner"))))
}

/// `ownsStore`: the store role, or Better Auth's role before roles were healed.
fn owns(m: &Membership, access: &Option<(String, bool)>) -> bool {
    match access {
        Some((_, owner)) => *owner,
        None => m.role.split(',').any(|r| r == "owner"),
    }
}

/// `memberStores` rows: (row, role name, owner).
pub(super) async fn member_stores(tx: &Tx<'_>, user_id: &str) -> R<Vec<(Row, Option<String>, bool)>> {
    let rows = tx
        .query(
            r#"select "organization"."id", "organization"."name", "organization"."slug", "organization"."logo", "member"."role", "member"."created_at" from "member" inner join "organization" on "organization"."id" = "member"."organization_id" where "member"."user_id" = $1 order by "organization"."name" asc"#,
            &[&user_id],
        )
        .await
        .map_err(dbe)?;
    let names: Vec<String> = rows.iter().map(|r| r.get(1)).collect();
    if names.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two stores with the same name (TS order is not fixed)"));
    }
    let mut out = Vec::new();
    for r in rows {
        let m = Membership { org: r.get(0), role: r.get(4) };
        let (_, access) = store_access(tx, &m.org, user_id).await?;
        let owner = owns(&m, &access);
        out.push((r, access.map(|a| a.0), owner));
    }
    Ok(out)
}

/// `account.stores`.
async fn stores(tx: &Tx<'_>, s: &Session) -> R<V> {
    let rows = member_stores(tx, &s.user_id).await?;
    Ok(V::A(
        rows.into_iter()
            .map(|(r, role_name, owner)| {
                let org: String = r.get(0);
                V::obj()
                    .set("organizationId", org.clone())
                    .set("name", r.get::<_, String>(1))
                    .set("slug", r.get::<_, String>(2))
                    .set("logo", opt_s(r.get(3)))
                    .set("roleName", opt_s(role_name))
                    .set("isOwner", owner)
                    .set("active", s.active_organization_id.as_deref() == Some(org.as_str()))
                    .set("joinedAt", V::Date(r.get(5)))
                    .build()
            })
            .collect(),
    ))
}

/// `parseAppsSettings(store.apps).installed` (procs::dashboard::apps_installed).
fn apps_installed(apps: Option<&Value>) -> Vec<String> {
    let Some(Value::Object(a)) = apps else { return vec![] };
    match a.get("settings") {
        None | Some(Value::Object(_)) => {}
        Some(_) => return vec![],
    }
    match a.get("installed") {
        Some(Value::Array(xs)) => {
            let mut out = Vec::new();
            for x in xs {
                match x.as_str() {
                    Some(s) if !s.is_empty() => out.push(s.to_string()),
                    _ => return vec![],
                }
            }
            out
        }
        _ => vec![],
    }
}

/// `account.storesWithApp`: organizations of the member's stores with the app installed.
async fn stores_with_app(tx: &Tx<'_>, s: &Session, input: &Value) -> R<V> {
    let app = str_key(input, "appId", 1, 200)?;
    // rust-api-ok: the member's own memberships (Better Auth caps them at 50)
    let orgs: Vec<String> = tx.query(r#"select "organization_id" from "member" where "member"."user_id" = $1"#, &[&s.user_id]).await.map_err(dbe)?.iter().map(|r| r.get(0)).collect();
    let mut out = Vec::new();
    for org in orgs {
        let sid: Option<String> = tx.query_one("select resolve_store_for_organization($1)::text", &[&org]).await.map_err(dbe)?.get(0);
        let Some(sid) = sid else { continue };
        in_store(tx, &sid).await?;
        let apps: Option<Value> = tx.query_opt(r#"select "apps" from "store" where "store"."id" = $1::text::uuid"#, &[&sid]).await.map_err(dbe)?.and_then(|r| r.get(0));
        if apps_installed(apps.as_ref()).iter().any(|a| *a == app) {
            out.push(V::S(org));
        }
    }
    Ok(V::A(out))
}

/// `account.leaveStore`: refused for the owner; Better Auth's `leaveOrganization`, then the staff row.
async fn leave_store(tx: &Tx<'_>, s: &Session, input: &Value, now: DateTime<Utc>) -> R<V> {
    let org = str_key(input, "organizationId", 1, 200)?;
    let row = tx.query_opt(r#"select "id", "role" from "member" where ("member"."user_id" = $1 and "member"."organization_id" = $2)"#, &[&s.user_id, &org]).await.map_err(dbe)?;
    let Some(row) = row else {
        return Err(err("NOT_FOUND", 404, "You are not a member of this store."));
    };
    let m = Membership { org: org.clone(), role: row.get(1) };
    let member_id: String = row.get(0);
    let (sid, access) = store_access(tx, &org, &s.user_id).await?;
    if owns(&m, &access) {
        return Err(err("FORBIDDEN", 403, "You own this store, so you cannot leave it. Hand it over to someone else first."));
    }
    cookie_only(s)?;
    // Better Auth: an organization owner who is the only owner cannot leave (their store role
    // says otherwise only before roles heal): TS answers that one.
    if m.role.split(',').map(str::trim).any(|r| r == "owner") {
        return Err(fb("Better Auth owner role on a non-owner store role (TS)"));
    }
    tx.execute(r#"delete from "member" where "member"."id" = $1"#, &[&member_id]).await.map_err(dbe)?;
    let was_active = s.active_organization_id.as_deref() == Some(org.as_str());
    if was_active {
        tx.execute(r#"update "session" set "active_organization_id" = null, "updated_at" = $2 where "session"."id" = $1"#, &[&s.session_id, &now]).await.map_err(dbe)?;
    }
    if let Some(sid) = sid {
        in_store(tx, &sid).await?;
        tx.execute(r#"delete from "store_member" where ("store_member"."store_id" = $1::text::uuid and "store_member"."user_id" = $2)"#, &[&sid, &s.user_id]).await.map_err(dbe)?;
    }
    Ok(V::obj().set("wasActive", was_active).build())
}

// ---- security / sessions ----

/// `describeUserAgent`: browser, system and kind in plain words.
pub(crate) fn describe_user_agent(ua: Option<&str>) -> V {
    let ua = ua.unwrap_or("");
    let has = |s: &str| ua.contains(s);
    let browser = if regex_find(ua, r"EdgA?/") {
        Some("Edge")
    } else if has("OPR/") || has("Opera") {
        Some("Opera")
    } else if has("SamsungBrowser/") {
        Some("Samsung Internet")
    } else if has("Firefox/") || has("FxiOS/") {
        Some("Firefox")
    } else if has("Chrome/") || has("CriOS/") {
        Some("Chrome")
    } else if has("Safari/") {
        Some("Safari")
    } else {
        None
    };
    let os = [("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS X", "macOS"), ("Macintosh", "macOS"), ("CrOS", "ChromeOS"), ("Linux", "Linux")]
        .iter()
        .find(|(k, _)| has(k))
        .map(|(_, v)| *v);
    let kind = if has("iPad") || has("Tablet") {
        "tablet"
    } else if has("Mobi") || has("iPhone") || has("Android") {
        "phone"
    } else {
        "computer"
    };
    V::obj().set("browser", browser.map(V::from).unwrap_or(V::Null)).set("os", os.map(V::from).unwrap_or(V::Null)).set("kind", kind).build()
}

fn regex_find(s: &str, re: &str) -> bool {
    regex::Regex::new(re).map(|r| r.is_match(s)).unwrap_or(false)
}

/// `account.security`: the sign-in email, Google, the latest sign-ins.
async fn security(tx: &Tx<'_>, s: &Session) -> R<V> {
    let Some(cfg) = super::config() else { return Err(fb("auth config missing (Google switch)")) };
    let linked: Option<DateTime<Utc>> = tx
        .query_opt(r#"select "created_at" from "account" where ("account"."user_id" = $1 and "account"."provider_id" = 'google') limit 1"#, &[&s.user_id])
        .await
        .map_err(dbe)?
        .map(|r| r.get(0));
    let rows = tx
        .query(
            r#"select "id", "method", "user_agent", "ip_masked", "city", "country", "created_at", "session_id" from "member_sign_in" where "member_sign_in"."user_id" = $1 order by "member_sign_in"."created_at" desc limit 11"#,
            &[&s.user_id],
        )
        .await
        .map_err(dbe)?;
    let at: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(6)).collect();
    if at.windows(2).take(10).any(|w| w[0] == w[1]) {
        return Err(fb("two sign-ins at the same time (TS order is not fixed)"));
    }
    let recent: Vec<V> = rows
        .iter()
        .take(10)
        .map(|r| {
            let sess: Option<String> = r.get(7);
            V::obj()
                .set("id", r.get::<_, String>(0))
                .set("method", r.get::<_, String>(1))
                .set("device", describe_user_agent(r.get::<_, Option<String>>(2).as_deref()))
                .set("ipMasked", opt_s(r.get(3)))
                .set("city", opt_s(r.get(4)))
                .set("country", opt_s(r.get(5)))
                .set("at", V::Date(r.get(6)))
                .set("current", sess.as_deref() == Some(s.session_id.as_str()))
                .build()
        })
        .collect();
    Ok(V::obj()
        .set("email", s.email.clone())
        .set("google", V::obj().set("available", cfg.google.is_some()).set("linkedAt", linked.map(V::Date).unwrap_or(V::Null)).build())
        .set("recentSignIns", V::A(recent))
        .build())
}

/// Better Auth's `freshAge` (default one day): `listSessions` refuses an older session.
const FRESH_AGE: Duration = Duration::days(1);

/// `account.sessions`: Better Auth's `listSessions` + `describeSessions`.
async fn sessions(tx: &Tx<'_>, s: &Session, now: DateTime<Utc>) -> R<V> {
    cookie_only(s)?;
    let created: DateTime<Utc> = tx.query_one(r#"select "created_at" from "session" where "session"."id" = $1"#, &[&s.session_id]).await.map_err(dbe)?.get(0);
    if now - created >= FRESH_AGE {
        return Err(fb("session older than freshAge: Better Auth refuses listSessions (TS answers 500)"));
    }
    let rows = tx
        .query(
            r#"select "id", "user_agent", "created_at", "updated_at" from "session" where "session"."user_id" = $1 and "session"."expires_at" > $2"#,
            &[&s.user_id, &now],
        )
        .await
        .map_err(dbe)?;
    let ids: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    let starts = if ids.is_empty() {
        vec![]
    } else {
        tx.query(
            r#"select "session_id", "ip_masked", "city", "country" from "member_sign_in" where ("member_sign_in"."user_id" = $1 and "member_sign_in"."session_id" = any($2))"#,
            &[&s.user_id, &ids],
        )
        .await
        .map_err(dbe)?
    };
    let mut seen: Vec<String> = Vec::new();
    for r in &starts {
        let sid: String = r.get(0);
        if seen.contains(&sid) {
            return Err(fb("two sign-in rows for one session (TS keeps the last read)"));
        }
        seen.push(sid);
    }
    let mut list: Vec<(bool, DateTime<Utc>, V)> = rows
        .iter()
        .map(|r| {
            let id: String = r.get(0);
            let start = starts.iter().find(|x| x.get::<_, String>(0) == id);
            let cell = |i: usize| start.and_then(|x| x.get::<_, Option<String>>(i));
            let current = id == s.session_id;
            let last: DateTime<Utc> = r.get(3);
            let v = V::obj()
                .set("id", id)
                .set("device", describe_user_agent(r.get::<_, Option<String>>(1).as_deref()))
                .set("ipMasked", opt_s(cell(1)))
                .set("city", opt_s(cell(2)))
                .set("country", opt_s(cell(3)))
                .set("signedInAt", V::Date(r.get(2)))
                .set("lastActiveAt", V::Date(last))
                .set("current", current)
                .build();
            (current, last, v)
        })
        .collect();
    let ms: Vec<i64> = list.iter().filter(|x| !x.0).map(|x| x.1.timestamp_millis()).collect();
    let mut sorted = ms.clone();
    sorted.sort_unstable();
    if sorted.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two devices active in the same millisecond (TS keeps the database order)"));
    }
    list.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.timestamp_millis().cmp(&a.1.timestamp_millis())));
    Ok(V::A(list.into_iter().map(|x| x.2).collect()))
}

/// `account.revokeSession`: one of the member's own other sessions.
async fn revoke_session(tx: &Tx<'_>, s: &Session, input: &Value) -> R<V> {
    let id = str_key(input, "id", 1, 200)?;
    if id == s.session_id {
        return Err(err("BAD_REQUEST", 400, "Use Log out in the account menu to sign out of this device."));
    }
    let token: Option<String> = tx
        .query_opt(r#"select "token" from "session" where ("session"."id" = $1 and "session"."user_id" = $2)"#, &[&id, &s.user_id])
        .await
        .map_err(dbe)?
        .map(|r| r.get(0));
    let Some(token) = token else {
        return Err(err("NOT_FOUND", 404, "That device is already signed out."));
    };
    cookie_only(s)?;
    // Better Auth `revokeSession`: the token's session is the caller's (checked above), deleted.
    store::delete_session(tx, &token).await.map_err(fb)?;
    Ok(V::obj().set("ok", true).build())
}

/// `account.revokeOtherSessions`: Better Auth signs out every other live browser session, then
/// every app sign-in goes too.
async fn revoke_other_sessions(tx: &Tx<'_>, s: &Session, now: DateTime<Utc>) -> R<V> {
    cookie_only(s)?;
    tx.execute(
        r#"delete from "session" where "session"."user_id" = $1 and "session"."expires_at" > $2 and "session"."id" <> $3"#,
        &[&s.user_id, &now, &s.session_id],
    )
    .await
    .map_err(dbe)?;
    tx.execute(
        r#"update "mobile_session" set "revoked_at" = $2, "revoked_reason" = 'signed_out_everywhere', "access_token_hash" = null, "access_expires_at" = null where ("mobile_session"."user_id" = $1 and "mobile_session"."revoked_at" is null)"#,
        &[&s.user_id, &now],
    )
    .await
    .map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

/// `account.deletion`: the email and the stores the member owns.
async fn deletion(tx: &Tx<'_>, s: &Session) -> R<V> {
    let owned: Vec<V> = member_stores(tx, &s.user_id).await?.into_iter().filter(|x| x.2).map(|x| V::S(x.0.get(1))).collect();
    Ok(V::obj().set("email", s.email.clone()).set("ownedStores", V::A(owned)).build())
}

// ---- invitations.preview (public) ----

/// `invitations.preview`: the accept page's store, inviter and role, before sign-in.
async fn preview(st: &AppState, input: &Value) -> R<V> {
    let id = str_key(input, "id", 1, 200)?;
    let mut client = st.pool.get().await.map_err(|e| fb(store::internal("pool", e)))?;
    let tx = client.transaction().await.map_err(dbe)?;
    let missing = || V::obj().set("state", "missing").build();
    let Some(row) = tx.query_opt(r#"select "organization_id", "email", "status", "expires_at", "inviter_id" from "invitation" where "invitation"."id" = $1"#, &[&id]).await.map_err(dbe)? else {
        return Ok(missing());
    };
    let org: String = row.get(0);
    let sid: Option<String> = tx.query_one("select resolve_store_for_organization($1)::text", &[&org]).await.map_err(dbe)?.get(0);
    let Some(sid) = sid else { return Ok(missing()) };
    let inviter: String = row.get(4);
    let inviter_name: Option<String> = tx.query_opt(r#"select "name" from "user" where "user"."id" = $1"#, &[&inviter]).await.map_err(dbe)?.map(|r| r.get(0));
    in_store(&tx, &sid).await?;
    let store_name: String = tx.query_opt(r#"select "name" from "store" where "store"."id" = $1::text::uuid"#, &[&sid]).await.map_err(dbe)?.map(|r| r.get(0)).unwrap_or_default();
    let role_name: Option<String> = tx
        .query_opt(
            r#"select "role"."name" from "store_invitation" inner join "role" on "role"."id" = "store_invitation"."role_id" and "role"."store_id" = $1::text::uuid where ("store_invitation"."store_id" = $1::text::uuid and "store_invitation"."invitation_id" = $2)"#,
            &[&sid, &id],
        )
        .await
        .map_err(dbe)?
        .map(|r| r.get(0));
    let status: String = row.get(2);
    let expires: DateTime<Utc> = row.get(3);
    let state = match status.as_str() {
        "accepted" => "accepted",
        "canceled" | "rejected" => "cancelled",
        _ if expires.timestamp_millis() <= Utc::now().timestamp_millis() => "expired",
        _ => "pending",
    };
    tx.commit().await.map_err(dbe)?;
    Ok(V::obj()
        .set("state", state)
        .set("email", row.get::<_, String>(1))
        .set("storeName", store_name)
        .set("inviterName", opt_s(inviter_name))
        .set("roleName", opt_s(role_name))
        .build())
}

// ---- mobile app ----

const ACCESS_PREFIX: &str = "kmm_at_";
const REFRESH_PREFIX: &str = "kmm_rt_";
const ACCESS_TTL: Duration = Duration::minutes(15);
const REFRESH_TTL: Duration = Duration::days(60);

fn sha256_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `newToken(prefix)`: 32 random bytes, base64url.
fn new_token(prefix: &str) -> String {
    format!("{prefix}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(store::random_bytes(32)))
}

fn shaped(token: &str, prefix: &str) -> bool {
    token.len() == prefix.len() + 43 && token.starts_with(prefix) && token[prefix.len()..].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `mobileIdOf`: the app's session id, FORBIDDEN for a browser session.
fn mobile_id(s: &Session) -> R<String> {
    s.session_id.strip_prefix("mobile:").map(str::to_string).ok_or_else(|| err("FORBIDDEN", 403, "Only the mobile app signs in with tokens"))
}

fn token_output(access: &str, access_at: DateTime<Utc>, refresh: &str, refresh_at: DateTime<Utc>) -> V {
    V::obj()
        .set("tokenType", "Bearer")
        .set("accessToken", access.to_string())
        .set("accessTokenExpiresAt", V::Date(access_at))
        .set("refreshToken", refresh.to_string())
        .set("refreshTokenExpiresAt", V::Date(refresh_at))
        .build()
}

/// `clientIp(context.headers)`: `cf-connecting-ip` behind Cloudflare, else `unknown` (no peer).
fn client_ip(headers: &HeaderMap) -> R<String> {
    let Some(cfg) = super::config() else { return Err(fb("auth config missing (client IP)")) };
    let cf = if cfg.cloudflare { super::limit::clean_address(headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok())) } else { None };
    Ok(cf.unwrap_or_else(|| "unknown".into()))
}

/// `limit(context, scope, id, rule)`: the shared sliding window on Redis.
async fn limit(st: &AppState, scope: &str, id: &str, max: i64, window_ms: i64) -> R<()> {
    let rd = st.redis.as_ref().ok_or_else(|| fb("no REDIS_URL (mobile rate limit)"))?;
    match super::limit::sliding(rd, &format!("ratelimit:{scope}:{id}"), max, window_ms).await.map_err(|e| fb(store::internal("mobile limit", e)))? {
        None => Ok(()),
        Some(retry_ms) => Err(Out::Err(
            RpcError::new("TOO_MANY_REQUESTS", 429, "Too many attempts. Please wait and try again.").with_data(serde_json::json!({ "retryAfterSeconds": ((retry_ms + 999) / 1000).max(1) })),
        )),
    }
}

/// `mobileAuth.refresh`: one refresh token buys a new pair; a spent one signs the device out.
async fn refresh(st: &AppState, headers: &HeaderMap, input: &Value) -> R<V> {
    let token = str_key(input, "refreshToken", 1, 200)?;
    let ip = client_ip(headers)?;
    limit(st, "mobile-refresh:ip", &ip, 60, 10 * 60 * 1000).await?;
    let invalid = |reason: &str, msg: &str| Out::Err(RpcError::new("UNAUTHORIZED", 401, msg).with_data(serde_json::json!({ "reason": reason })));
    if !shaped(&token, REFRESH_PREFIX) {
        return Err(invalid("refresh_invalid", "Sign in again"));
    }
    let hash = sha256_hex(&token);
    let now = store::now_ms();
    let mut client = st.pool.get().await.map_err(|e| fb(store::internal("pool", e)))?;
    let tx = client.transaction().await.map_err(dbe)?;
    let row = tx
        .query_opt(r#"select "token_hash", "session_id", "expires_at", "used_at" from "mobile_refresh_token" where "mobile_refresh_token"."token_hash" = $1 for update"#, &[&hash])
        .await
        .map_err(dbe)?;
    let Some(row) = row else { return Err(invalid("refresh_invalid", "Sign in again")) };
    let stored: String = row.get(0);
    if !(stored.len() == hash.len() && bool::from(subtle::ConstantTimeEq::ct_eq(stored.as_bytes(), hash.as_bytes()))) {
        return Err(invalid("refresh_invalid", "Sign in again"));
    }
    let sid: String = row.get(1);
    let sess = tx
        .query_opt(r#"select "user_id", "revoked_at" from "mobile_session" where "mobile_session"."id" = $1 for update"#, &[&sid])
        .await
        .map_err(dbe)?;
    let Some(sess) = sess else { return Err(invalid("refresh_invalid", "Sign in again")) };
    if sess.get::<_, Option<DateTime<Utc>>>(1).is_some() {
        return Err(invalid("refresh_invalid", "Sign in again"));
    }
    if row.get::<_, Option<DateTime<Utc>>>(3).is_some() {
        tx.execute(
            r#"update "mobile_session" set "revoked_at" = $2, "revoked_reason" = 'refresh_reused', "access_token_hash" = null, "access_expires_at" = null where ("mobile_session"."id" = $1 and "mobile_session"."revoked_at" is null)"#,
            &[&sid, &now],
        )
        .await
        .map_err(dbe)?;
        tx.commit().await.map_err(dbe)?;
        return Err(invalid("refresh_reused", "This sign-in was used on another device. Sign in again."));
    }
    let expires: DateTime<Utc> = row.get(2);
    if expires.timestamp_millis() <= now.timestamp_millis() {
        return Err(invalid("refresh_invalid", "Sign in again"));
    }
    let access = new_token(ACCESS_PREFIX);
    let refresh = new_token(REFRESH_PREFIX);
    let (access_at, refresh_at) = (now + ACCESS_TTL, now + REFRESH_TTL);
    tx.execute(r#"update "mobile_refresh_token" set "used_at" = $2 where "mobile_refresh_token"."token_hash" = $1"#, &[&hash, &now]).await.map_err(dbe)?;
    tx.execute(
        r#"insert into "mobile_refresh_token" ("token_hash", "session_id", "expires_at", "used_at", "created_at") values ($1, $2, $3, default, $4)"#,
        &[&sha256_hex(&refresh), &sid, &refresh_at, &now],
    )
    .await
    .map_err(dbe)?;
    tx.execute(r#"delete from "mobile_refresh_token" where ("mobile_refresh_token"."session_id" = $1 and "mobile_refresh_token"."expires_at" < $2)"#, &[&sid, &now]).await.map_err(dbe)?;
    tx.execute(
        r#"update "mobile_session" set "access_token_hash" = $2, "access_expires_at" = $3, "expires_at" = $4, "last_used_at" = $5 where "mobile_session"."id" = $1"#,
        &[&sid, &sha256_hex(&access), &access_at, &refresh_at, &now],
    )
    .await
    .map_err(dbe)?;
    tx.commit().await.map_err(dbe)?;
    Ok(token_output(&access, access_at, &refresh, refresh_at))
}

/// `mobileAuth.signOut`: the device's push row goes, then the session is revoked.
async fn sign_out(tx: &Tx<'_>, s: &Session, now: DateTime<Utc>) -> R<V> {
    let id = mobile_id(s)?;
    tx.execute(r#"delete from "mobile_push" where "mobile_push"."session_id" = $1"#, &[&id]).await.map_err(dbe)?;
    tx.execute(
        r#"update "mobile_session" set "revoked_at" = $3, "revoked_reason" = 'sign_out', "access_token_hash" = null, "access_expires_at" = null where ("mobile_session"."id" = $1 and "mobile_session"."user_id" = $2 and "mobile_session"."revoked_at" is null)"#,
        &[&id, &s.user_id, &now],
    )
    .await
    .map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

/// `ExpoPushTokenSchema` (trimmed) and `MobilePushPlatformSchema`.
async fn register_push(tx: &Tx<'_>, s: &Session, input: &Value, now: DateTime<Utc>) -> R<V> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let token = match input.get("token") {
        Some(Value::String(t)) => {
            let t = js_trim(t);
            if t.encode_utf16().count() > 200 || !regex_find(t, r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$") {
                return Err(bad_input("token"));
            }
            t.to_string()
        }
        _ => return Err(bad_input("token")),
    };
    let platform = match input.get("platform").and_then(|v| v.as_str()) {
        Some(p @ ("ios" | "android")) => p.to_string(),
        _ => return Err(bad_input("platform")),
    };
    let id = mobile_id(s)?;
    tx.execute(
        r#"update "mobile_push" set "expo_push_token" = null, "updated_at" = $3 where ("mobile_push"."expo_push_token" = $1 and "mobile_push"."session_id" <> $2)"#,
        &[&token, &id, &now],
    )
    .await
    .map_err(dbe)?;
    tx.execute(
        r#"insert into "mobile_push" ("session_id", "expo_push_token", "platform", "alerts_on", "sound_on", "min_total_paise", "created_at", "updated_at") values ($1, $2, $3, default, default, default, $4, $4)
           on conflict ("session_id") do update set "expo_push_token" = $2, "platform" = $3, "updated_at" = $4"#,
        &[&id, &token, &platform, &now],
    )
    .await
    .map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

async fn remove_push(tx: &Tx<'_>, s: &Session, now: DateTime<Utc>) -> R<V> {
    let id = mobile_id(s)?;
    tx.execute(r#"update "mobile_push" set "expo_push_token" = null, "updated_at" = $2 where "mobile_push"."session_id" = $1"#, &[&id, &now]).await.map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

/// `mobilePushSettingsOf`.
async fn settings_of(tx: &Tx<'_>, id: &str) -> R<V> {
    let row = tx
        .query_opt(r#"select "alerts_on", "sound_on", "min_total_paise", "expo_push_token" from "mobile_push" where "mobile_push"."session_id" = $1"#, &[&id])
        .await
        .map_err(dbe)?;
    Ok(match row {
        None => V::obj().set("alertsOn", true).set("soundOn", true).set("minTotalPaise", V::Null).set("registered", false).build(),
        Some(r) => V::obj()
            .set("alertsOn", r.get::<_, bool>(0))
            .set("soundOn", r.get::<_, bool>(1))
            .set("minTotalPaise", r.get::<_, Option<i32>>(2).map(|n| V::I(n as i64)).unwrap_or(V::Null))
            .set("registered", r.get::<_, Option<String>>(3).is_some())
            .build(),
    })
}

async fn push_settings(tx: &Tx<'_>, s: &Session) -> R<V> {
    let id = mobile_id(s)?;
    settings_of(tx, &id).await
}

/// `MobilePushSettingsSchema`: both switches, and a minimum total (paise) or null.
async fn save_push_settings(tx: &Tx<'_>, s: &Session, input: &Value, now: DateTime<Utc>) -> R<V> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let b = |k: &str| input.get(k).and_then(|v| v.as_bool()).ok_or_else(|| bad_input(k));
    let (alerts, sound) = (b("alertsOn")?, b("soundOn")?);
    let min: Option<i32> = match input.get("minTotalPaise") {
        Some(Value::Null) => None,
        Some(Value::Number(n)) => {
            let f = n.as_f64().ok_or_else(|| bad_input("minTotalPaise"))?;
            if f.fract() != 0.0 || !(0.0..=2_000_000_000.0).contains(&f) {
                return Err(bad_input("minTotalPaise"));
            }
            Some(f as i32)
        }
        _ => return Err(bad_input("minTotalPaise")),
    };
    let id = mobile_id(s)?;
    tx.execute(
        r#"insert into "mobile_push" ("session_id", "expo_push_token", "platform", "alerts_on", "sound_on", "min_total_paise", "created_at", "updated_at") values ($1, default, default, $2, $3, $4, $5, $5)
           on conflict ("session_id") do update set "alerts_on" = $2, "sound_on" = $3, "min_total_paise" = $4, "updated_at" = $5"#,
        &[&id, &alerts, &sound, &min, &now],
    )
    .await
    .map_err(dbe)?;
    settings_of(tx, &id).await
}

/// `mobileAuth.stores` (`mobileStoresOf`).
async fn mobile_stores_out(tx: &Tx<'_>, s: &Session) -> R<V> {
    let rows = tx
        .query(
            "select o.id as organization_id, o.name, o.slug, o.logo, m.role, resolve_store_for_organization(o.id)::text as store_id
             from member m join organization o on o.id = m.organization_id where m.user_id = $1 order by o.name",
            &[&s.user_id],
        )
        .await
        .map_err(dbe)?;
    let names: Vec<String> = rows.iter().map(|r| r.get(1)).collect();
    if names.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two stores with the same name (TS order is not fixed)"));
    }
    let stores: Vec<V> = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("organizationId", r.get::<_, String>(0))
                .set("name", r.get::<_, String>(1))
                .set("slug", r.get::<_, String>(2))
                .set("logo", opt_s(r.get(3)))
                .set("role", r.get::<_, String>(4))
                .set("hasStore", r.get::<_, Option<String>>(5).is_some())
                .build()
        })
        .collect();
    Ok(V::obj().set("activeOrganizationId", opt_s(s.active_organization_id.clone())).set("stores", V::A(stores)).build())
}

/// `mobileAuth.switchStore`: a store the member belongs to becomes the app's active one.
async fn switch_store(tx: &Tx<'_>, s: &Session, input: &Value) -> R<V> {
    let org = str_key(input, "organizationId", 1, 200)?;
    let id = mobile_id(s)?;
    let found = tx
        .query_opt(
            "select m.role, resolve_store_for_organization($1)::text as store_id from member m where m.organization_id = $1 and m.user_id = $2 limit 1",
            &[&org, &s.user_id],
        )
        .await
        .map_err(dbe)?;
    let Some(found) = found else { return Err(err("FORBIDDEN", 403, "Not a member of this store")) };
    if found.get::<_, Option<String>>(1).is_none() {
        return Err(err("NOT_FOUND", 404, "No store for this organization"));
    }
    let moved = tx
        .execute(
            r#"update "mobile_session" set "active_organization_id" = $3 where ("mobile_session"."id" = $1 and "mobile_session"."user_id" = $2 and "mobile_session"."revoked_at" is null)"#,
            &[&id, &s.user_id, &org],
        )
        .await
        .map_err(dbe)?;
    if moved == 0 {
        return Err(Out::Err(RpcError::unauthorized("Sign in required")));
    }
    Ok(V::obj().set("activeOrganizationId", org).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones_like_ts() {
        assert_eq!(normalise_phone("  ").as_deref(), Some(""));
        assert_eq!(normalise_phone("98765 43210").as_deref(), Some("+919876543210"));
        assert_eq!(normalise_phone("+91 98765-43210").as_deref(), Some("+919876543210"));
        assert_eq!(normalise_phone("09876543210").as_deref(), Some("+919876543210"));
        assert_eq!(normalise_phone("+44 20 7946 0958").as_deref(), Some("+442079460958"));
        assert_eq!(normalise_phone("12345"), None);
        assert_eq!(normalise_phone("abc"), None);
        assert_eq!(normalise_phone("+0123456789"), None);
    }

    #[test]
    fn devices_like_ts() {
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0";
        let v = crate::rpc::encode(&describe_user_agent(Some(ua)), &mut vec![], &mut vec![]);
        assert_eq!(v, serde_json::json!({ "browser": "Edge", "os": "Windows", "kind": "computer" }));
        let v = crate::rpc::encode(&describe_user_agent(None), &mut vec![], &mut vec![]);
        assert_eq!(v, serde_json::json!({ "browser": null, "os": null, "kind": "computer" }));
    }
}
