//! The signed forward from the Next storefront, the same scheme Next uses for the Bun + Hono
//! service: `apps/storefront/src/lib/hono-island/route.ts` (`honoForwardToken`,
//! `honoForwardNonce`) and `apps/storefront-hono/src/routing.ts` (`forwardedRequest`).
//!
//! Next sends the headers its proxy derived (`x-store-id`, `x-pathname`, market headers, the
//! shopper's cookies), the shopper's Host in `x-hono-host` (fetch sets its own `host`) and
//! `x-hono-forward: <nonce>.<base64url HMAC-SHA256(SETTINGS_SECRET, "hono-forward|<store>|<host>|<nonce>")>`.
//! Only a request whose signature verifies is trusted; its store and host are taken from those
//! headers, exactly like the Hono service does.
use axum::http::{header, HeaderMap, HeaderValue};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use uuid::Uuid;

pub const FORWARD_HEADER: &str = "x-hono-forward";
pub const HOST_HEADER: &str = "x-hono-host";
pub const STORE_HEADER: &str = "x-store-id";
pub const NONCE_HEADER: &str = "x-nonce";

fn sign(secret: &str, store_id: &str, host: &str, nonce: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("hono-forward|{store_id}|{host}|{nonce}").as_bytes());
    URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

/// `honoForwardToken`: the header value Next sends (used by the tests and local tools).
#[allow(dead_code)]
pub fn token(secret: &str, store_id: &str, host: &str, nonce: &str) -> String {
    format!("{nonce}.{}", sign(secret, store_id, host, nonce))
}

/// `/^[A-Za-z0-9+/=_-]{8,64}$/`
fn nonce_ok(n: &str) -> bool {
    (8..=64).contains(&n.len())
        && n.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'_' | b'-'))
}

/// Same length and bytes, without stopping at the first difference (`timingSafeEqual`).
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// `honoForwardNonce`: the nonce a valid forward carries, else None.
pub fn verify(secret: &str, store_id: Option<&str>, host: Option<&str>, value: Option<&str>) -> Option<String> {
    let (Some(store_id), Some(host), Some(value)) = (store_id, host, value) else { return None };
    if secret.is_empty() || store_id.is_empty() || host.is_empty() || value.is_empty() {
        return None;
    }
    let dot = value.rfind('.')?;
    if dot == 0 {
        return None;
    }
    let nonce = &value[..dot];
    if !nonce_ok(nonce) {
        return None;
    }
    let want = sign(secret, store_id, host, nonce);
    same(value[dot + 1..].as_bytes(), want.as_bytes()).then(|| nonce.to_string())
}

/// A verified forward: the store Next resolved and the shopper's Host.
#[derive(Debug, Clone, PartialEq)]
pub struct Forwarded {
    pub store: Uuid,
    pub host: String,
}

pub enum Check {
    /// Signed by Next: headers rewritten as the Hono service does (Host restored, the forward
    /// headers removed, the nonce set).
    Forwarded(Forwarded),
    /// No forward header and unsigned requests are allowed (`RS_ALLOW_UNSIGNED=1`).
    Direct,
    /// Missing or bad signature: 403.
    Refused,
}

/// Checks a request's headers and rewrites them in place for a verified forward.
pub fn check(secret: &str, allow_unsigned: bool, headers: &mut HeaderMap) -> Check {
    let get = |h: &HeaderMap, n: &str| h.get(n).and_then(|v| v.to_str().ok()).map(str::to_string);
    if !headers.contains_key(FORWARD_HEADER) {
        return if allow_unsigned { Check::Direct } else { Check::Refused };
    }
    let store_id = get(headers, STORE_HEADER);
    let host = get(headers, HOST_HEADER);
    let nonce = verify(secret, store_id.as_deref(), host.as_deref(), get(headers, FORWARD_HEADER).as_deref());
    let (Some(nonce), Some(store_id), Some(host)) = (nonce, store_id, host) else { return Check::Refused };
    // A signed store id that is not a UUID can never be ours.
    let Ok(store) = Uuid::parse_str(&store_id) else { return Check::Refused };
    let (Ok(host_v), Ok(nonce_v)) = (HeaderValue::from_str(&host), HeaderValue::from_str(&nonce)) else {
        return Check::Refused;
    };
    headers.remove(FORWARD_HEADER);
    headers.remove(HOST_HEADER);
    headers.insert(header::HOST, host_v);
    headers.insert(NONCE_HEADER, nonce_v);
    Check::Forwarded(Forwarded { store, host })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Printed by the TS signer (apps/storefront/src/lib/hono-island/route.ts honoForwardToken)
    // with `bun -e`, 24 Dec 2026.
    const SECRET: &str = "test-secret-0123456789abcdef";
    const STORE: &str = "0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b";
    const TS_TOKEN: &str = "AbCdEfGh12345678==.DIu2mSHn_uI8eXIu-g3A9Q0lvLlxb3smspBrYZrfSwo";

    #[test]
    fn matches_the_ts_signer() {
        assert_eq!(token(SECRET, STORE, "www.example.in", "AbCdEfGh12345678=="), TS_TOKEN);
        assert_eq!(
            token("s", "abc", "localhost:3100", "n_n-n/n+n"),
            "n_n-n/n+n.mcYDrfZ454JxPt16SzQZ_9PX-lnpRqLanvqX8YNEIIs"
        );
    }

    #[test]
    fn verifies_like_hono_forward_nonce() {
        let ok = verify(SECRET, Some(STORE), Some("www.example.in"), Some(TS_TOKEN));
        assert_eq!(ok.as_deref(), Some("AbCdEfGh12345678=="));
        // Another host, store or secret, a changed signature, a bad nonce: refused.
        assert!(verify(SECRET, Some(STORE), Some("evil.in"), Some(TS_TOKEN)).is_none());
        assert!(verify(SECRET, Some("0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0c"), Some("www.example.in"), Some(TS_TOKEN)).is_none());
        assert!(verify("other", Some(STORE), Some("www.example.in"), Some(TS_TOKEN)).is_none());
        assert!(verify(SECRET, Some(STORE), Some("www.example.in"), Some(&TS_TOKEN.replace("Swo", "Swp"))).is_none());
        assert!(verify("", Some(STORE), Some("www.example.in"), Some(TS_TOKEN)).is_none());
        let short = token(SECRET, STORE, "www.example.in", "abc");
        assert!(verify(SECRET, Some(STORE), Some("www.example.in"), Some(&short)).is_none());
        let bad = token(SECRET, STORE, "www.example.in", "abcdefgh!");
        assert!(verify(SECRET, Some(STORE), Some("www.example.in"), Some(&bad)).is_none());
        assert!(verify(SECRET, Some(STORE), Some("www.example.in"), Some(".abc")).is_none());
        assert!(verify(SECRET, None, Some("www.example.in"), Some(TS_TOKEN)).is_none());
    }

    #[test]
    fn check_rewrites_headers() {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, "127.0.0.1:4600".parse().unwrap());
        h.insert(STORE_HEADER, STORE.parse().unwrap());
        h.insert(HOST_HEADER, "www.example.in".parse().unwrap());
        h.insert(FORWARD_HEADER, TS_TOKEN.parse().unwrap());
        match check(SECRET, false, &mut h) {
            Check::Forwarded(f) => {
                assert_eq!(f.store.to_string(), STORE);
                assert_eq!(f.host, "www.example.in");
            }
            _ => panic!("not forwarded"),
        }
        assert_eq!(h.get(header::HOST).unwrap(), "www.example.in");
        assert_eq!(h.get(NONCE_HEADER).unwrap(), "AbCdEfGh12345678==");
        assert!(h.get(FORWARD_HEADER).is_none() && h.get(HOST_HEADER).is_none());
    }

    #[test]
    fn unsigned_only_when_allowed() {
        let mut h = HeaderMap::new();
        assert!(matches!(check(SECRET, false, &mut h), Check::Refused));
        assert!(matches!(check(SECRET, true, &mut h), Check::Direct));
        // A present but wrong signature is refused even when unsigned requests are allowed.
        h.insert(STORE_HEADER, STORE.parse().unwrap());
        h.insert(HOST_HEADER, "www.example.in".parse().unwrap());
        h.insert(FORWARD_HEADER, "AbCdEfGh12345678==.nope".parse().unwrap());
        assert!(matches!(check(SECRET, true, &mut h), Check::Refused));
    }
}
