//! Per-IP limit on Shopify's public JSON, like Next's `shopifyJsonResponse`
//! (`apps/storefront/src/lib/shopify-json/respond.ts`): 120 requests a minute per IP under the
//! scope `shopify-json:ip` (`SHOPIFY_JSON.ipRule`), a sliding window
//! (`@commerce/core` rate-limit `checkRateLimit` + the memory store), answered with
//! `429 {"errors":"Too many requests. Please slow down."}` and `retry-after` in whole seconds.
//!
//! Next keeps the window in Dragonfly, shared by every storefront process; this one is in memory
//! per process (each Rust process allows its own 120 a minute).
use axum::http::HeaderMap;
use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::sync::Mutex;

pub const LIMIT: usize = 120;
pub const WINDOW_MS: u64 = 60_000;
pub const TOO_MANY: &str = "{\"errors\":\"Too many requests. Please slow down.\"}";

/// `isShopifyJsonPath` (lib/shopify-json/paths.ts): the paths the limit covers.
pub fn is_shopify_json_path(path: &str) -> bool {
    if path == "/products.json" || path == "/collections.json" {
        return true;
    }
    let one_segment = |s: &str| !s.is_empty() && !s.contains('/');
    if let Some(rest) = path.strip_prefix("/collections/") {
        if let Some(h) = rest.strip_suffix("/products.json") {
            if one_segment(h) {
                return true;
            }
        }
        if let Some(h) = rest.strip_suffix(".json") {
            if one_segment(h) {
                return true;
            }
        }
    }
    if let Some(rest) = path.strip_prefix("/products/") {
        for ext in [".json", ".js", ".md"] {
            if let Some(h) = rest.strip_suffix(ext) {
                if one_segment(h) {
                    return true;
                }
            }
        }
    }
    false
}

/// `TRUSTED_PROXY` (`@commerce/core` rate-limit/ip.ts): `cloudflare` believes
/// `cf-connecting-ip`; anything else believes no header.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum TrustedProxy {
    Cloudflare,
    None,
}

impl TrustedProxy {
    pub fn from_env(v: Option<&str>) -> Self {
        match v.map(|s| s.trim().to_ascii_lowercase()) {
            Some(s) if s == "cloudflare" => TrustedProxy::Cloudflare,
            _ => TrustedProxy::None,
        }
    }
}

/// `cleanAddress`: trimmed, hex/digits/colons/dots only, at most 64, IPv4-mapped prefix off.
fn clean(raw: Option<&str>) -> Option<String> {
    let v = raw?.trim();
    if v.is_empty() || v.len() > 64 || !v.bytes().all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.') {
        return None;
    }
    Some(match v.strip_prefix("::ffff:") {
        Some(rest) if v.contains('.') => rest.to_string(),
        _ => v.to_string(),
    })
}

/// `clientIp`. `peer` is the TCP peer only for a direct request: behind Next the peer is the
/// Next server, and Next's route handlers have no peer either, so both share `unknown`.
pub fn client_ip(headers: &HeaderMap, mode: TrustedProxy, peer: Option<IpAddr>) -> String {
    if mode == TrustedProxy::Cloudflare {
        if let Some(cf) = clean(headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok())) {
            return cf;
        }
    }
    clean(peer.map(|p| p.to_string()).as_deref()).unwrap_or_else(|| "unknown".into())
}

/// Sliding-window hits per key, like `createMemoryRateLimitStore`.
#[derive(Default)]
pub struct Limiter {
    hits: Mutex<HashMap<String, VecDeque<u64>>>,
}

impl Limiter {
    /// Records one hit; `Err(retry_after_seconds)` when over the limit (`retryAfterSeconds`).
    pub fn hit(&self, key: &str, now_ms: u64) -> Result<(), u64> {
        let mut map = self.hits.lock().unwrap();
        // Keep memory bounded: drop idle keys now and then.
        if map.len() > 50_000 {
            map.retain(|_, q| q.back().is_some_and(|t| *t > now_ms.saturating_sub(WINDOW_MS)));
        }
        let q = map.entry(key.to_string()).or_default();
        let cutoff = now_ms.saturating_sub(WINDOW_MS);
        while q.front().is_some_and(|t| *t <= cutoff) {
            q.pop_front();
        }
        q.push_back(now_ms);
        // Next's Redis store keeps every hit, refused ones too; cap the memory anyway.
        if q.len() > LIMIT * 4 {
            q.pop_front();
        }
        if q.len() <= LIMIT {
            return Ok(());
        }
        let oldest = *q.front().unwrap_or(&now_ms);
        let retry_ms = WINDOW_MS.saturating_sub(now_ms - oldest);
        Err(retry_ms.div_ceil(1000).max(1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_like_is_shopify_json_path() {
        for p in [
            "/products.json",
            "/collections.json",
            "/collections/all/products.json",
            "/collections/all.json",
            "/products/x.json",
            "/products/x.js",
            "/products/x.md",
        ] {
            assert!(is_shopify_json_path(p), "{p}");
        }
        for p in ["/robots.txt", "/sitemap.xml", "/products/x", "/products/a/b.json", "/products/.json", "/llms.txt"] {
            assert!(!is_shopify_json_path(p), "{p}");
        }
    }

    #[test]
    fn client_ip_rules() {
        let mut h = HeaderMap::new();
        h.insert("cf-connecting-ip", " 203.0.113.9 ".parse().unwrap());
        h.insert("x-forwarded-for", "1.1.1.1".parse().unwrap());
        assert_eq!(client_ip(&h, TrustedProxy::Cloudflare, None), "203.0.113.9");
        assert_eq!(client_ip(&h, TrustedProxy::None, None), "unknown");
        let peer: IpAddr = "::ffff:10.0.0.2".parse().unwrap();
        assert_eq!(client_ip(&h, TrustedProxy::None, Some(peer)), "10.0.0.2");
        h.insert("cf-connecting-ip", "junk<script>".parse().unwrap());
        assert_eq!(client_ip(&h, TrustedProxy::Cloudflare, None), "unknown");
        assert_eq!(TrustedProxy::from_env(Some(" Cloudflare ")), TrustedProxy::Cloudflare);
        assert_eq!(TrustedProxy::from_env(Some("x")), TrustedProxy::None);
    }

    #[test]
    fn sliding_window_and_retry_after() {
        let l = Limiter::default();
        for i in 0..LIMIT as u64 {
            assert!(l.hit("a", 1_000 + i).is_ok());
        }
        // The 121st in the same minute: wait until the first hit leaves the window.
        assert_eq!(l.hit("a", 30_000), Err(31)); // 60000 - (30000 - 1000) = 31000 ms
        assert!(l.hit("b", 30_000).is_ok());
        // A minute after the first hits, room again.
        assert!(l.hit("a", 61_200).is_ok());
    }
}
