//! Who is calling: the same two ways in as `packages/api/src/procedures/base.ts`, read-only.
//!
//! - **Phone app**: `Authorization: Bearer kmm_at_…` (`authenticateMobileAccess`): SHA-256 of the
//!   token looked up in `mobile_session`, compared in constant time; revoked → `invalid_token`,
//!   access expired → `access_expired`. TS writes `last_used_at` at most every 5 minutes; when
//!   that write is due api-rs falls back, so the TS call makes it.
//! - **Browser**: Better Auth's signed `better-auth.session_token` cookie (`__Secure-` prefix on
//!   https): `<token>.<base64 HMAC-SHA256(AUTH_SECRET, token)>` (better-call `getSignedCookie`),
//!   then the `session` row by token, joined to `user`. When Better Auth would write (refresh a
//!   session older than `updateAge`, delete an expired one) api-rs falls back.
//!   The `session_data` cookie cache is ignored: the database answers every call, so a revoked
//!   session stops at once here (TS may accept it for up to 5 minutes from the cache).
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio_postgres::Client;

use crate::rpc::{Out, RpcError};

pub const MOBILE_ACCESS_PREFIX: &str = "kmm_at_";
const LAST_USED_EVERY: Duration = Duration::minutes(5);
/// `createMerchantAuth` session: expiresIn 7 days, updateAge 1 day.
const EXPIRES_IN: Duration = Duration::days(7);
const UPDATE_AGE: Duration = Duration::days(1);

#[derive(Debug, Clone)]
pub struct Session {
    pub user_id: String,
    pub email: String,
    pub name: String,
    pub active_organization_id: Option<String>,
    pub session_id: String,
}

/// The cookie's value for `name`, URL-decoded (better-call encodes the signed value).
pub fn cookie(headers: &axum::http::HeaderMap, name: &str) -> Option<String> {
    for h in headers.get_all(axum::http::header::COOKIE) {
        let Ok(s) = h.to_str() else { continue };
        for part in s.split(';') {
            let part = part.trim();
            if let Some((k, v)) = part.split_once('=') {
                if k.trim() == name {
                    return Some(
                        percent_encoding::percent_decode_str(v.trim())
                            .decode_utf8_lossy()
                            .into_owned(),
                    );
                }
            }
        }
    }
    None
}

/// better-call `getSignedCookie`: the token when the signature is right.
pub fn verify_signed(value: &str, secret: &str) -> Option<String> {
    let pos = value.rfind('.')?;
    if pos < 1 {
        return None;
    }
    let (token, sig) = (&value[..pos], &value[pos + 1..]);
    if sig.len() != 44 || !sig.ends_with('=') {
        return None;
    }
    let raw = base64::engine::general_purpose::STANDARD.decode(sig).ok()?;
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(token.as_bytes());
    mac.verify_slice(&raw).ok()?;
    Some(token.to_string())
}

/// For tests and the harness: the cookie value Better Auth would set for `token`.
#[allow(dead_code)]
pub fn sign(token: &str, secret: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(token.as_bytes());
    let sig = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    format!("{token}.{sig}")
}

fn bearer(headers: &axum::http::HeaderMap) -> Option<String> {
    let v = headers.get(axum::http::header::AUTHORIZATION)?.to_str().ok()?;
    let re = regex::Regex::new(r"(?i)^Bearer\s+(\S+)$").ok()?;
    let t = re.captures(v)?.get(1)?.as_str().to_string();
    t.starts_with(MOBILE_ACCESS_PREFIX).then_some(t)
}

fn shaped(token: &str) -> bool {
    let rest = &token[MOBILE_ACCESS_PREFIX.len()..];
    token.len() == MOBILE_ACCESS_PREFIX.len() + 43
        && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The caller's session, an `UNAUTHORIZED` like TS, or a fallback when TS would write.
pub async fn session(
    db: &Client,
    headers: &axum::http::HeaderMap,
    secret: &str,
    now: DateTime<Utc>,
) -> Result<Session, Out> {
    if let Some(token) = bearer(headers) {
        return mobile(db, &token, now).await;
    }
    // The one name Better Auth reads (`__Secure-` only on an https admin); without the auth
    // config (no ADMIN_URL) either name.
    let raw = match crate::ba::session_cookie_name() {
        Some(name) => cookie(headers, &name),
        None => cookie(headers, "__Secure-better-auth.session_token").or_else(|| cookie(headers, "better-auth.session_token")),
    };
    let Some(raw) = raw else {
        return Err(RpcError::unauthorized("Sign in required").into());
    };
    let Some(token) = verify_signed(&raw, secret) else {
        return Err(RpcError::unauthorized("Sign in required").into());
    };
    let row = db
        .query_opt(
            "select s.id, s.expires_at, s.active_organization_id, u.id as uid, u.email, u.name
             from session s join \"user\" u on u.id = s.user_id where s.token = $1 limit 1",
            &[&token],
        )
        .await
        .map_err(|e| Out::Fallback(format!("db: {e}")))?;
    let Some(r) = row else {
        return Err(RpcError::unauthorized("Sign in required").into());
    };
    let expires: DateTime<Utc> = r.get("expires_at");
    if expires <= now {
        // Better Auth deletes the row, then answers no session.
        return Err(Out::Fallback("expired session (TS deletes it)".into()));
    }
    if expires - EXPIRES_IN + UPDATE_AGE <= now {
        return Err(Out::Fallback("session refresh due (TS writes it)".into()));
    }
    Ok(Session {
        user_id: r.get("uid"),
        email: r.get("email"),
        name: r.get("name"),
        active_organization_id: r.get("active_organization_id"),
        session_id: r.get("id"),
    })
}

async fn mobile(db: &Client, token: &str, now: DateTime<Utc>) -> Result<Session, Out> {
    let invalid = || {
        Out::Err(
            RpcError::unauthorized("Sign in required")
                .with_data(serde_json::json!({ "reason": "invalid_token" })),
        )
    };
    if !shaped(token) {
        return Err(invalid());
    }
    let hash = hex(&Sha256::digest(token.as_bytes()));
    let row = db
        .query_opt(
            "select ms.id, ms.access_token_hash, ms.access_expires_at, ms.revoked_at, ms.last_used_at,
                    ms.active_organization_id, u.id as uid, u.email, u.name
             from mobile_session ms join \"user\" u on u.id = ms.user_id
             where ms.access_token_hash = $1 limit 1",
            &[&hash],
        )
        .await
        .map_err(|e| Out::Fallback(format!("db: {e}")))?;
    let Some(r) = row else { return Err(invalid()) };
    let stored: Option<String> = r.get("access_token_hash");
    let revoked: Option<DateTime<Utc>> = r.get("revoked_at");
    let same = stored
        .as_deref()
        .map(|s| s.len() == hash.len() && !s.is_empty() && bool::from(s.as_bytes().ct_eq(hash.as_bytes())))
        .unwrap_or(false);
    if !same || revoked.is_some() {
        return Err(invalid());
    }
    let access: Option<DateTime<Utc>> = r.get("access_expires_at");
    if access.map(|a| a <= now).unwrap_or(true) {
        return Err(Out::Err(
            RpcError::unauthorized("Access token expired")
                .with_data(serde_json::json!({ "reason": "access_expired" })),
        ));
    }
    let last: DateTime<Utc> = r.get("last_used_at");
    if now - last > LAST_USED_EVERY {
        return Err(Out::Fallback("mobile last_used_at due (TS writes it)".into()));
    }
    let id: String = r.get("id");
    Ok(Session {
        user_id: r.get("uid"),
        email: r.get("email"),
        name: r.get("name"),
        active_organization_id: r.get("active_organization_id"),
        session_id: format!("mobile:{id}"),
    })
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_cookie_round_trip() {
        let s = sign("abc123", "secret-secret");
        assert_eq!(verify_signed(&s, "secret-secret").as_deref(), Some("abc123"));
        assert_eq!(verify_signed(&s, "other"), None);
        assert_eq!(verify_signed("abc123", "secret-secret"), None);
        assert_eq!(verify_signed("abc123.short=", "secret-secret"), None);
    }

    #[test]
    fn mobile_token_shape() {
        let good = format!("{MOBILE_ACCESS_PREFIX}{}", "a".repeat(43));
        assert!(shaped(&good));
        assert!(!shaped(&format!("{MOBILE_ACCESS_PREFIX}{}", "a".repeat(42))));
        assert!(!shaped(&format!("{MOBILE_ACCESS_PREFIX}{}+", "a".repeat(42))));
    }
}
