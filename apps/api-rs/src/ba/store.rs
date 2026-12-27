//! Better Auth's rows and the session read (`getSession` / `getSessionFromCtx`).
//!
//! The auth tables are platform-level (no `store_id`, no row-level security, owned by Better
//! Auth), so these queries run on a pooled connection as the `app` role, like the Drizzle
//! adapter does. Timestamps are written in milliseconds (a JS `Date`), so what is stored is what
//! the JSON says.
use aes_gcm::aead::rand_core::RngCore;
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use deadpool_postgres::GenericClient;
use serde_json::{json, Map, Value};
use tokio_postgres::Row;

use super::cookies::{self, Cached};
use super::{Config, Reply, Req};

pub const EXPIRES_IN: Duration = Duration::days(7);
pub const UPDATE_AGE: Duration = Duration::days(1);
/// `freshAge` (passkey registration needs a session younger than a day).
pub const FRESH_AGE: Duration = Duration::days(1);

pub type Db = deadpool_postgres::Object;

/// Now in whole milliseconds, like `new Date()`.
pub fn now_ms() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

/// `toISOString()`: milliseconds, `Z` (the database's microseconds are cut, like a JS Date).
pub fn iso(t: DateTime<Utc>) -> String {
    let t = DateTime::from_timestamp_millis(t.timestamp_millis()).unwrap_or(t);
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn iso_opt(t: Option<DateTime<Utc>>) -> Value {
    t.map(|t| Value::from(iso(t))).unwrap_or(Value::Null)
}

/// `createRandomStringGenerator(alphabets)(size)` with an unbiased pick from the OS RNG.
pub fn random_string(size: usize, alphabet: &[u8]) -> String {
    let n = alphabet.len();
    let limit = 256 - (256 % n);
    let mut out = String::with_capacity(size);
    let mut buf = [0u8; 64];
    while out.len() < size {
        aes_gcm::aead::OsRng.fill_bytes(&mut buf);
        for &b in buf.iter() {
            if (b as usize) < limit {
                out.push(alphabet[b as usize % n] as char);
                if out.len() == size {
                    break;
                }
            }
        }
    }
    out
}

pub const ALNUM: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
/// better-auth `generateRandomString` default alphabet: a-z, 0-9, A-Z, `-_`.
pub const URLSAFE: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
pub const LOWER_DIGITS: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
pub const DIGITS: &[u8] = b"0123456789";

/// `generateId(32)`: ids and session tokens.
pub fn gen_id() -> String {
    random_string(32, ALNUM)
}

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    aes_gcm::aead::OsRng.fill_bytes(&mut v);
    v
}

/// A database error: the detail goes to the log only; the fallback reason (a response header the
/// caller may pass on) stays generic.
pub fn db_err(e: impl std::fmt::Display) -> String {
    internal("db", e)
}

/// Logs `e` and gives the generic reason `"<kind> error"`.
pub fn internal(kind: &str, e: impl std::fmt::Display) -> String {
    eprintln!("auth {kind} error: {e}");
    format!("{kind} error")
}

const SESSION_COLS: &str = "s.id, s.expires_at, s.token, s.created_at, s.updated_at, s.ip_address, s.user_agent, s.user_id, s.active_organization_id";
const USER_COLS: &str = "u.id as u_id, u.name as u_name, u.email as u_email, u.email_verified as u_email_verified, u.image as u_image, u.created_at as u_created_at, u.updated_at as u_updated_at";

/// The session object Better Auth answers (key order as `parseSessionOutput`).
pub fn session_json(r: &Row) -> Value {
    json!({
        "expiresAt": iso(r.get("expires_at")),
        "token": r.get::<_, String>("token"),
        "createdAt": iso(r.get("created_at")),
        "updatedAt": iso(r.get("updated_at")),
        "ipAddress": r.get::<_, Option<String>>("ip_address"),
        "userAgent": r.get::<_, Option<String>>("user_agent"),
        "userId": r.get::<_, String>("user_id"),
        "activeOrganizationId": r.get::<_, Option<String>>("active_organization_id"),
        "id": r.get::<_, String>("id"),
    })
}

/// The user object (`parseUserOutput`): no phone, it is not a Better Auth field.
pub fn user_json_prefixed(r: &Row, p: &str) -> Value {
    let c = |k: &str| format!("{p}{k}");
    json!({
        "name": r.get::<_, String>(c("name").as_str()),
        "email": r.get::<_, String>(c("email").as_str()),
        "emailVerified": r.get::<_, bool>(c("email_verified").as_str()),
        "image": r.get::<_, Option<String>>(c("image").as_str()),
        "createdAt": iso(r.get(c("created_at").as_str())),
        "updatedAt": iso(r.get(c("updated_at").as_str())),
        "id": r.get::<_, String>(c("id").as_str()),
    })
}

/// A signed-in session as the endpoints see it (`ctx.context.session`).
#[derive(Clone)]
pub struct Sess {
    pub session: Value,
    pub user: Value,
}

impl Sess {
    pub fn s(&self, k: &str) -> Option<&str> {
        self.session.get(k).and_then(|v| v.as_str())
    }
    pub fn u(&self, k: &str) -> Option<&str> {
        self.user.get(k).and_then(|v| v.as_str())
    }
    pub fn token(&self) -> &str {
        self.s("token").unwrap_or("")
    }
    pub fn user_id(&self) -> &str {
        self.u("id").unwrap_or("")
    }
    pub fn created_at(&self) -> Option<DateTime<Utc>> {
        self.s("createdAt").and_then(|t| DateTime::parse_from_rfc3339(t).ok()).map(|t| t.with_timezone(&Utc))
    }
}

pub async fn find_session(db: &Db, token: &str) -> Result<Option<(Sess, DateTime<Utc>)>, String> {
    // rust-api-ok: fixed column lists, the token is $1
    let sql = format!("select {SESSION_COLS}, {USER_COLS} from session s join \"user\" u on u.id = s.user_id where s.token = $1 limit 1");
    let st = db.prepare_cached(&sql).await.map_err(db_err)?;
    let row = db.query_opt(&st, &[&token]).await.map_err(db_err)?;
    Ok(row.map(|r| (Sess { session: session_json(&r), user: user_json_prefixed(&r, "u_") }, r.get("expires_at"))))
}

pub async fn delete_session(db: &impl GenericClient, token: &str) -> Result<(), String> {
    let st = db.prepare_cached("delete from session where token = $1").await.map_err(db_err)?;
    db.execute(&st, &[&token]).await.map_err(db_err)?;
    Ok(())
}

/// `internalAdapter.updateSession` (sets `updated_at` like the adapter): the new session object.
pub async fn update_session_org(db: &impl GenericClient, token: &str, org: Option<&str>, now: DateTime<Utc>) -> Result<Option<Value>, String> {
    // rust-api-ok: fixed column list
    let sql = format!("update session s set active_organization_id = $2, updated_at = $3 where s.token = $1 returning {SESSION_COLS}");
    let st = db.prepare_cached(&sql).await.map_err(db_err)?;
    let row = db.query_opt(&st, &[&token, &org, &now]).await.map_err(db_err)?;
    Ok(row.map(|r| session_json(&r)))
}

/// `createSession(userId)`: a new row, `generateId(32)` id and token, 7 days.
pub async fn create_session(db: &impl GenericClient, user_id: &str, ip: &str, ua: &str, now: DateTime<Utc>) -> Result<Value, String> {
    let sql = format!(
        // rust-api-ok: SESSION_COLS is a fixed column list
        "insert into session as s (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id)
         values ($1, $2, $3, $4, $4, $5, $6, $7) returning {SESSION_COLS}"
    );
    let st = db.prepare_cached(&sql).await.map_err(db_err)?;
    let expires = now + EXPIRES_IN;
    let row = db
        .query_one(&st, &[&gen_id(), &expires, &gen_id(), &now, &ip, &ua, &user_id])
        .await
        .map_err(db_err)?;
    Ok(session_json(&row))
}


/// `maskIp` (packages/core member-account/sign-ins.ts).
pub fn mask_ip(ip: &str) -> Option<String> {
    let v = ip.trim();
    if v.is_empty() {
        return None;
    }
    let parts: Vec<&str> = v.split('.').collect();
    if parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit())) {
        return Some(format!("{}.{}.{}.x", parts[0], parts[1], parts[2]));
    }
    if v.contains(':') {
        let groups: Vec<&str> = v.split(':').filter(|g| !g.is_empty()).take(3).collect();
        return if groups.is_empty() { None } else { Some(format!("{}::x", groups.join(":"))) };
    }
    None
}

/// `onSignIn` → `recordMemberSignIn`: one row, then this member's rows older than 90 days go.
/// A failure is logged and never blocks the sign-in (like the TS hook).
pub async fn record_sign_in(db: &impl GenericClient, cfg: &Config, req: &Req, user_id: &str, session: &Value, path: &str) {
    let method = if path.starts_with("/sign-in/email-otp") {
        "email_otp"
    } else if path.starts_with("/passkey/") {
        "passkey"
    } else if path == "/callback/google" {
        "google"
    } else {
        "other"
    };
    let ip = session.get("ipAddress").and_then(|v| v.as_str()).unwrap_or("");
    let ua: Option<String> = session.get("userAgent").and_then(|v| v.as_str()).map(|s| js_slice(s, 512));
    let header = |n: &str, max: usize| -> Option<String> {
        if !cfg.cloudflare {
            return None;
        }
        let v = req.header(n)?.trim();
        if v.is_empty() { None } else { Some(js_slice(v, max)) }
    };
    let sid = session.get("id").and_then(|v| v.as_str()).unwrap_or("");
    // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
    let sql = format!("insert into member_sign_in (id, user_id, session_id, method, ip_masked, user_agent, city, country) values ({}::text, $1, $2, $3, $4, $5, $6, $7)", crate::procs::writes::NEW_ID_SQL);
    let run = async {
        let st = db.prepare_cached(&sql).await?;
        db.execute(&st, &[&user_id, &sid, &method, &mask_ip(ip), &ua, &header("cf-ipcity", 80), &header("cf-ipcountry", 2)]).await?;
        let del = db.prepare_cached("delete from member_sign_in where user_id = $1 and created_at < now() - interval '90 days'").await?;
        db.execute(&del, &[&user_id]).await?;
        Ok::<_, tokio_postgres::Error>(())
    };
    if let Err(e) = run.await {
        eprintln!("auth: sign-in record failed: {e}");
    }
}

/// `String.prototype.slice(0, n)` on UTF-16 units (whole characters here).
fn js_slice(s: &str, n: usize) -> String {
    let mut units = 0usize;
    let mut out = String::new();
    for ch in s.chars() {
        units += ch.len_utf16();
        if units > n {
            break;
        }
        out.push(ch);
    }
    out
}

/// What the session cookie should look like after a sign-in or a session change
/// (`setSessionCookie`): the signed token, `dont_remember` when asked, then the cache.
pub fn set_session_cookie(cfg: &Config, req: &Req, out: &mut Reply, secret: &str, sess: &Sess, dont_remember: Option<bool>, now: DateTime<Utc>) {
    let drm = dont_remember.unwrap_or_else(|| cookies::get_signed(req, &cookies::name(cfg, cookies::DONT_REMEMBER), secret).is_some());
    let max_age = if drm { None } else { Some(cookies::SESSION_MAX_AGE) };
    let token_name = cookies::name(cfg, cookies::SESSION_TOKEN);
    out.cookies.push(cookies::line(cfg, &token_name, &cookies::sign_value(sess.token(), secret), max_age));
    if drm {
        let n = cookies::name(cfg, cookies::DONT_REMEMBER);
        out.cookies.push(cookies::line(cfg, &n, &cookies::sign_value("true", secret), None));
    }
    cookies::set_cache(cfg, req, out, secret, &sess.session, &sess.user, drm, now.timestamp_millis());
}

pub struct ReadOpts {
    pub disable_cache: bool,
    pub disable_refresh: bool,
}

/// What `get-session` (and every endpoint's session middleware) finds.
pub enum Read {
    /// No session: the endpoint answers `null` / 401. Cookies to clear are already in `out`.
    None,
    Some(Sess),
    /// The refresh update matched no row: 401 FAILED_TO_GET_SESSION.
    Failed,
}

/// Better Auth `getSession` with `cookieCache` on, `deferSessionRefresh` off, for GET.
///
/// One deliberate difference: a valid cookie cache is only used when the session row still
/// exists (one indexed read), so a signed-out or revoked session stops at once here; TS trusts
/// the cache for up to 5 minutes. The answer and cookies are otherwise the same.
pub async fn read_session(db: &Db, cfg: &Config, req: &Req, out: &mut Reply, secret: &str, opts: &ReadOpts) -> Result<Read, String> {
    let token_name = cookies::name(cfg, cookies::SESSION_TOKEN);
    let data_name = cookies::name(cfg, cookies::SESSION_DATA);
    let Some(token) = cookies::get_signed(req, &token_name, secret) else {
        return Ok(Read::None);
    };
    let data_cookie = cookies::get_chunked(req, &data_name);
    let use_cache = !opts.disable_cache;
    let cached: Option<Cached> = if use_cache { data_cookie.as_deref().and_then(|v| cookies::decode_cache(v, secret)) } else { None };
    if use_cache && data_cookie.is_some() && cached.is_none() {
        cookies::expire(cfg, out, &data_name);
    }
    let dont_remember = cookies::get_signed(req, &cookies::name(cfg, cookies::DONT_REMEMBER), secret).is_some();
    let now = now_ms();
    if let Some(c) = cached {
        let token_ok = c.session.get("token").and_then(|v| v.as_str()) == Some(token.as_str());
        let version_ok = c.version.as_deref().unwrap_or("1") == "1";
        let sess_exp = c
            .session
            .get("expiresAt")
            .and_then(|v| v.as_str())
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .map(|t| t.timestamp_millis());
        let fresh = c.expires_at >= now.timestamp_millis() && sess_exp.map(|e| e >= now.timestamp_millis()).unwrap_or(false);
        if token_ok && version_ok && fresh {
            // The row must still be there (see above).
            let st = db.prepare_cached("select 1 from session where token = $1 and expires_at > $2").await.map_err(db_err)?;
            if db.query_opt(&st, &[&token, &now]).await.map_err(db_err)?.is_some() {
                return Ok(Read::Some(Sess { session: c.session, user: c.user }));
            }
        } else {
            cookies::expire(cfg, out, &data_name);
        }
    }
    let found = find_session(db, &token).await?;
    let (sess, expires) = match found {
        Some((s, e)) if e >= now => (s, e),
        other => {
            cookies::delete_session(cfg, req, out);
            if other.is_some() {
                delete_session(db, &token).await?;
            }
            return Ok(Read::None);
        }
    };
    if dont_remember || opts.disable_refresh {
        return Ok(Read::Some(sess));
    }
    if expires - EXPIRES_IN + UPDATE_AGE <= now {
        // rust-api-ok: fixed column list
        let sql = format!("update session s set expires_at = $2, updated_at = $3 where s.token = $1 returning {SESSION_COLS}");
        let st = db.prepare_cached(&sql).await.map_err(db_err)?;
        let row = db.query_opt(&st, &[&token, &(now + EXPIRES_IN), &now]).await.map_err(db_err)?;
        let Some(row) = row else {
            cookies::delete_session(cfg, req, out);
            return Ok(Read::Failed);
        };
        let updated = Sess { session: session_json(&row), user: sess.user };
        set_session_cookie(cfg, req, out, secret, &updated, Some(false), now);
        return Ok(Read::Some(updated));
    }
    cookies::set_cache(cfg, req, out, secret, &sess.session, &sess.user, dont_remember, now.timestamp_millis());
    Ok(Read::Some(sess))
}

/// `findUserByEmail`: the user object and whether the email is verified.
pub async fn find_user_by_email(db: &impl GenericClient, email: &str) -> Result<Option<Value>, String> {
    let st = db
        .prepare_cached("select id as u_id, name as u_name, email as u_email, email_verified as u_email_verified, image as u_image, created_at as u_created_at, updated_at as u_updated_at from \"user\" where email = $1 limit 1")
        .await
        .map_err(db_err)?;
    Ok(db.query_opt(&st, &[&email]).await.map_err(db_err)?.map(|r| user_json_prefixed(&r, "u_")))
}

/// `findUserById`.
pub async fn find_user_by_id(db: &impl GenericClient, id: &str) -> Result<Option<Value>, String> {
    let st = db
        .prepare_cached("select id as u_id, name as u_name, email as u_email, email_verified as u_email_verified, image as u_image, created_at as u_created_at, updated_at as u_updated_at from \"user\" where id = $1 limit 1")
        .await
        .map_err(db_err)?;
    Ok(db.query_opt(&st, &[&id]).await.map_err(db_err)?.map(|r| user_json_prefixed(&r, "u_")))
}

/// `findVerificationValue(identifier)`: the newest row, then Better Auth deletes every expired
/// verification row (all identifiers), as 1.7.14 does on each read.
pub async fn find_verification(db: &impl GenericClient, identifier: &str, now: DateTime<Utc>) -> Result<Option<(String, DateTime<Utc>)>, String> {
    let find = db
        .prepare_cached("select value, expires_at from verification where identifier = $1 order by created_at desc limit 1")
        .await
        .map_err(db_err)?;
    let row = db.query_opt(&find, &[&identifier]).await.map_err(db_err)?;
    let cleanup = db.prepare_cached("delete from verification where expires_at < $1").await.map_err(db_err)?;
    db.execute(&cleanup, &[&now]).await.map_err(db_err)?;
    Ok(row.map(|r| (r.get(0), r.get(1))))
}

/// `consumeVerificationValue(identifier)`: every row for it deleted in one statement; the newest
/// comes back (only one caller gets it).
pub async fn consume_verification(db: &impl GenericClient, identifier: &str) -> Result<Option<(String, DateTime<Utc>)>, String> {
    let st = db
        .prepare_cached("delete from verification where identifier = $1 returning value, expires_at, created_at")
        .await
        .map_err(db_err)?;
    let rows = db.query(&st, &[&identifier]).await.map_err(db_err)?;
    Ok(rows.iter().max_by_key(|r| r.get::<_, DateTime<Utc>>(2)).map(|r| (r.get(0), r.get(1))))
}

/// `createVerificationValue`: a `generateId(32)` row.
pub async fn create_verification(db: &impl GenericClient, identifier: &str, value: &str, expires_at: DateTime<Utc>, now: DateTime<Utc>) -> Result<(), String> {
    let st = db
        .prepare_cached("insert into verification (id, identifier, value, expires_at, created_at, updated_at) values ($1, $2, $3, $4, $5, $5)")
        .await
        .map_err(db_err)?;
    db.execute(&st, &[&gen_id(), &identifier, &value, &expires_at, &now]).await.map_err(db_err)?;
    Ok(())
}

/// `deleteVerificationByIdentifier`.
pub async fn delete_verification(db: &impl GenericClient, identifier: &str) -> Result<(), String> {
    let st = db.prepare_cached("delete from verification where identifier = $1").await.map_err(db_err)?;
    db.execute(&st, &[&identifier]).await.map_err(db_err)?;
    Ok(())
}

/// The organization object (`filterOutputFields(organization)`).
pub fn org_json(r: &Row) -> Value {
    json!({
        "name": r.get::<_, String>("name"),
        "slug": r.get::<_, String>("slug"),
        "logo": r.get::<_, Option<String>>("logo"),
        "createdAt": iso(r.get("created_at")),
        "metadata": r.get::<_, Option<String>>("metadata"),
        "id": r.get::<_, String>("id"),
    })
}

/// A passkey row as the plugin answers it (every column; `createdAt` may be null).
pub fn passkey_json(r: &Row) -> Value {
    let mut m = Map::new();
    m.insert("name".into(), r.get::<_, Option<String>>("name").into());
    m.insert("publicKey".into(), r.get::<_, String>("public_key").into());
    m.insert("userId".into(), r.get::<_, String>("user_id").into());
    m.insert("credentialID".into(), r.get::<_, String>("credential_id").into());
    m.insert("counter".into(), r.get::<_, i32>("counter").into());
    m.insert("deviceType".into(), r.get::<_, String>("device_type").into());
    m.insert("backedUp".into(), r.get::<_, bool>("backed_up").into());
    m.insert("transports".into(), r.get::<_, Option<String>>("transports").into());
    m.insert("createdAt".into(), iso_opt(r.get("created_at")));
    m.insert("aaguid".into(), r.get::<_, Option<String>>("aaguid").into());
    m.insert("id".into(), r.get::<_, String>("id").into());
    Value::Object(m)
}

pub const PASSKEY_COLS: &str = "id, name, public_key, user_id, credential_id, counter, device_type, backed_up, transports, created_at, aaguid";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_ips_like_ts() {
        assert_eq!(mask_ip("203.0.113.7").as_deref(), Some("203.0.113.x"));
        assert_eq!(mask_ip("2001:db8:85a3::8a2e:370:7334").as_deref(), Some("2001:db8:85a3::x"));
        assert_eq!(mask_ip(""), None);
        assert_eq!(mask_ip("junk"), None);
    }

    #[test]
    fn random_ids() {
        let a = gen_id();
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|b| b.is_ascii_alphanumeric()));
        assert_ne!(a, gen_id());
        assert!(random_string(6, DIGITS).bytes().all(|b| b.is_ascii_digit()));
    }

    #[test]
    fn iso_cuts_to_millis() {
        let t = DateTime::parse_from_rfc3339("2026-12-25T10:00:00.123456Z").unwrap().with_timezone(&Utc);
        assert_eq!(iso(t), "2026-12-25T10:00:00.123Z");
    }
}
