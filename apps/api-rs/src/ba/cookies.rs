//! Better Auth's cookies, byte for byte (better-call 1.4 `serializeCookie` / `signCookieValue`,
//! better-auth `cookies/index.ts`, `cookies/session-store.ts`):
//!
//! - names `better-auth.<name>`, `__Secure-` in front when the admin URL is https;
//! - attributes in better-call's order: `Max-Age`, `Path=/`, `HttpOnly`, `Secure`, `SameSite=Lax`;
//! - a signed value is `encodeURIComponent("<value>.<base64 HMAC-SHA256(secret, value)>")`;
//! - `session_data` (cookie cache, "compact" strategy): base64url (no padding) of
//!   `{"session":{session,user,updatedAt,version:"1"},"expiresAt":ms,"signature"}` where the
//!   signature is base64url HMAC-SHA256 over `JSON.stringify({...payload, expiresAt})`;
//!   split into `.0`, `.1`, … chunks past 4050 bytes like `createSessionStore`.
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{Map, Value};
use sha2::Sha256;

use super::{Config, Reply, Req};

pub const SESSION_TOKEN: &str = "session_token";
pub const SESSION_DATA: &str = "session_data";
pub const DONT_REMEMBER: &str = "dont_remember";
pub const PASSKEY: &str = "better-auth-passkey";
/// `session.expiresIn` (7 days) and `cookieCache.maxAge` (5 minutes).
pub const SESSION_MAX_AGE: i64 = 60 * 60 * 24 * 7;
pub const CACHE_MAX_AGE: i64 = 300;
const MAX_COOKIE_SIZE: usize = 4050;

pub fn name(cfg: &Config, short: &str) -> String {
    format!("{}better-auth.{short}", if cfg.secure { "__Secure-" } else { "" })
}

/// better-call `parseCookies`: first value wins, trimmed, surrounding quotes dropped,
/// `decodeURIComponent` when it decodes.
pub fn parse(headers: &axum::http::HeaderMap) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for h in headers.get_all(axum::http::header::COOKIE) {
        let Ok(s) = h.to_str() else { continue };
        let mut index = 0usize;
        while index < s.len() {
            let Some(eq_rel) = s[index..].find('=') else { break };
            let eq = index + eq_rel;
            let end = match s[index..].find(';') {
                None => s.len(),
                Some(e) => index + e,
            };
            if end < eq {
                index = s[..eq].rfind(';').map(|p| p + 1).unwrap_or(0).max(index + 1);
                continue;
            }
            let key = s[index..eq].trim().to_string();
            if !out.iter().any(|(k, _)| *k == key) {
                let mut val = s[eq + 1..end].trim();
                if val.starts_with('"') && val.len() >= 2 {
                    val = &val[1..val.len() - 1];
                }
                let decoded = if val.contains('%') {
                    percent_encoding::percent_decode_str(val).decode_utf8().map(|c| c.into_owned()).unwrap_or_else(|_| val.to_string())
                } else {
                    val.to_string()
                };
                out.push((key, decoded));
            }
            index = end + 1;
        }
    }
    out
}

/// JavaScript `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let keep = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')');
        if keep {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `serializeCookieValue` with Better Auth's attributes (path /, httpOnly, sameSite lax).
pub fn line(cfg: &Config, name: &str, encoded_value: &str, max_age: Option<i64>) -> String {
    let mut c = format!("{name}={encoded_value}");
    if let Some(m) = max_age {
        c.push_str(&format!("; Max-Age={m}"));
    }
    c.push_str("; Path=/; HttpOnly");
    if cfg.secure {
        c.push_str("; Secure");
    }
    c.push_str("; SameSite=Lax");
    c
}

/// better-call `signCookieValue`: `crate::auth::sign` (shared with the oRPC session check),
/// URI-encoded.
pub fn sign_value(value: &str, secret: &str) -> String {
    encode_uri_component(&crate::auth::sign(value, secret))
}

/// `ctx.getSignedCookie`: the value when present and correctly signed.
pub fn get_signed(req: &Req, name: &str, secret: &str) -> Option<String> {
    let raw = req.cookie(name)?;
    crate::auth::verify_signed(raw, secret)
}

/// `expireCookie`: drop earlier Set-Cookie lines for it, then `name=; Max-Age=0`.
pub fn expire(cfg: &Config, out: &mut Reply, name: &str) {
    let l = line(cfg, name, "", Some(0));
    out.replace_cookie(name, l);
}

/// `deleteSessionCookie`: token, data, the request's data chunks, then dont_remember.
pub fn delete_session(cfg: &Config, req: &Req, out: &mut Reply) {
    let data = name(cfg, SESSION_DATA);
    expire(cfg, out, &name(cfg, SESSION_TOKEN));
    expire(cfg, out, &data);
    for (n, _) in req.cookies.iter().filter(|(n, _)| is_chunk_of(&data, n)) {
        out.cookies.push(line(cfg, n, "", Some(0)));
    }
    expire(cfg, out, &name(cfg, DONT_REMEMBER));
}

/// `name` itself or `name.<index>`.
fn is_chunk_of(base: &str, n: &str) -> bool {
    if n == base {
        return true;
    }
    match n.strip_prefix(base).and_then(|r| r.strip_prefix('.')) {
        Some(i) => !i.is_empty() && i.bytes().all(|b| b.is_ascii_digit()) && (i == "0" || !i.starts_with('0')),
        None => false,
    }
}

/// `getChunkedCookie`: the data cookie, or its chunks joined in index order.
pub fn get_chunked(req: &Req, base: &str) -> Option<String> {
    if let Some(v) = req.cookie(base) {
        if !v.is_empty() {
            return Some(v.to_string());
        }
    }
    let mut chunks: Vec<(u32, &str)> = req
        .cookies
        .iter()
        .filter(|(n, _)| n != base && is_chunk_of(base, n))
        .filter_map(|(n, v)| n[base.len() + 1..].parse().ok().map(|i| (i, v.as_str())))
        .collect();
    if chunks.is_empty() {
        return None;
    }
    chunks.sort_by_key(|c| c.0);
    Some(chunks.into_iter().map(|c| c.1).collect())
}

fn hmac_b64url(secret: &str, data: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(data.as_bytes());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

/// `setCookieCache` (compact): sets the data cookie (chunked when long) after expiring the
/// request's old chunks, in `createSessionStore().chunk()` order.
pub fn set_cache(cfg: &Config, req: &Req, out: &mut Reply, secret: &str, session: &Value, user: &Value, dont_remember: bool, now_ms: i64) {
    let max_age = if dont_remember { None } else { Some(CACHE_MAX_AGE) };
    let expires_at = now_ms + max_age.unwrap_or(60) * 1000;
    let mut payload = Map::new();
    payload.insert("session".into(), session.clone());
    payload.insert("user".into(), user.clone());
    payload.insert("updatedAt".into(), Value::from(now_ms));
    payload.insert("version".into(), Value::from("1"));
    let mut signed = payload.clone();
    signed.insert("expiresAt".into(), Value::from(expires_at));
    let signature = hmac_b64url(secret, &Value::Object(signed).to_string());
    let mut whole = Map::new();
    whole.insert("session".into(), Value::Object(payload));
    whole.insert("expiresAt".into(), Value::from(expires_at));
    whole.insert("signature".into(), Value::from(signature));
    let data = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Value::Object(whole).to_string());

    let base = name(cfg, SESSION_DATA);
    // Expired entries for every chunk the request carried, keyed by name (a JS object).
    let mut entries: Vec<(String, String)> = req
        .cookies
        .iter()
        .filter(|(n, _)| is_chunk_of(&base, n))
        .map(|(n, _)| (n.clone(), line(cfg, n, "", Some(0))))
        .collect();
    let overhead = line(cfg, &format!("{base}.99"), "", max_age).len();
    let size = MAX_COOKIE_SIZE.saturating_sub(overhead);
    let count = if size == 0 { usize::MAX } else { data.len().div_ceil(size) };
    let mut fresh: Vec<(String, String)> = Vec::new();
    if count <= 1 {
        fresh.push((base.clone(), line(cfg, &base, &encode_uri_component(&data), max_age)));
    } else if count <= 100 {
        for i in 0..count {
            let part = &data[i * size..((i + 1) * size).min(data.len())];
            let n = format!("{base}.{i}");
            fresh.push((n.clone(), line(cfg, &n, &encode_uri_component(part), max_age)));
        }
    }
    for (n, l) in fresh {
        match entries.iter_mut().find(|(k, _)| *k == n) {
            Some(e) => e.1 = l,
            None => entries.push((n, l)),
        }
    }
    out.cookies.extend(entries.into_iter().map(|e| e.1));
}

/// A verified cookie cache: the session and user objects as cached.
pub struct Cached {
    pub session: Value,
    pub user: Value,
    pub expires_at: i64,
    pub version: Option<String>,
}

/// `decodeCookieCache` (compact): None when it does not parse or the signature is wrong.
pub fn decode_cache(value: &str, secret: &str) -> Option<Cached> {
    let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(value.trim_end_matches('=')).ok()?;
    let v: Value = serde_json::from_slice(&raw).ok()?;
    let o = v.as_object()?;
    let payload = o.get("session")?.as_object()?.clone();
    let expires_at = o.get("expiresAt")?.as_i64()?;
    let signature = o.get("signature")?.as_str()?;
    let mut signed = payload.clone();
    signed.insert("expiresAt".into(), Value::from(expires_at));
    let want = hmac_b64url(secret, &Value::Object(signed).to_string());
    if want.len() != signature.len() || !bool::from(subtle::ConstantTimeEq::ct_eq(want.as_bytes(), signature.as_bytes())) {
        return None;
    }
    let session = payload.get("session")?.clone();
    let user = payload.get("user")?.clone();
    payload.get("updatedAt")?.as_f64()?;
    // `cookieCachePayloadSchema`: session.{id,userId,token,expiresAt,...} and user.{id,email,...}.
    for k in ["id", "userId", "token", "expiresAt", "createdAt", "updatedAt"] {
        session.get(k)?;
    }
    for k in ["id", "email", "name", "emailVerified", "createdAt", "updatedAt"] {
        user.get(k)?;
    }
    let version = payload.get("version").and_then(|v| v.as_str()).map(str::to_string);
    Some(Cached { session, user, expires_at, version })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_like_js() {
        assert_eq!(encode_uri_component("a.b/c+d=="), "a.b%2Fc%2Bd%3D%3D");
        assert_eq!(encode_uri_component("é"), "%C3%A9");
    }

    #[test]
    fn chunk_names() {
        assert!(is_chunk_of("x", "x"));
        assert!(is_chunk_of("x", "x.0"));
        assert!(is_chunk_of("x", "x.12"));
        assert!(!is_chunk_of("x", "x.01"));
        assert!(!is_chunk_of("x", "x."));
        assert!(!is_chunk_of("x", "xy"));
    }
}
