//! Calls to outside services at an address a merchant typed: `safeFetch` and `readCapped`
//! (packages/core/src/net/safe-fetch.ts). Public https hosts only: every hop's host is resolved
//! and refused when any address is private, loopback, link-local, CGNAT, documentation,
//! multicast or reserved; redirects are followed by hand (GET/HEAD only, at most `max_redirects`),
//! and headers go only to the first origin. A connector's trusted origins (env, e.g.
//! `GROWTHBOOK_TRUSTED_ORIGINS`) skip the check with a plain fetch that never follows a redirect,
//! which is also how the parity tool points both sides at its local fakes.
use std::net::IpAddr;
use std::sync::OnceLock;
use std::time::Duration;

/// One client for merchant-address calls: redirects are never followed by reqwest.
fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap_or_default())
}

pub(super) struct Fetched {
    pub status: u16,
    pub content_length: Option<u64>,
    pub res: reqwest::Response,
}

/// Why a fetch did not get an answer (`BlockedUrlError` or a network failure): callers that map
/// every failure to one message (GrowthBook's "unreachable") need no more than this.
#[derive(Debug)]
pub(super) struct FetchFailed(#[allow(dead_code)] pub String);

fn blocked_v4(o: [u8; 4]) -> bool {
    let [a, b, c, _] = o;
    a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 192 && b == 0 && c == 0)
        || (a == 192 && b == 0 && c == 2)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

fn blocked_v6(g: [u16; 8]) -> bool {
    let v4 = |hi: u16, lo: u16| [(hi >> 8) as u8, (hi & 0xff) as u8, (lo >> 8) as u8, (lo & 0xff) as u8];
    if g[..5].iter().all(|x| *x == 0) {
        if g[5] == 0xffff {
            return blocked_v4(v4(g[6], g[7]));
        }
        if g[5] == 0 {
            return true;
        }
    }
    if g[0] == 0x64 && g[1] == 0xff9b {
        return true;
    }
    if g[0] == 0x2002 {
        return blocked_v4(v4(g[1], g[2]));
    }
    if g[0] == 0x2001 && (g[1] == 0 || g[1] == 0xdb8) {
        return true;
    }
    (g[0] & 0xfe00) == 0xfc00 || (g[0] & 0xffc0) == 0xfe80 || (g[0] & 0xffc0) == 0xfec0 || (g[0] & 0xff00) == 0xff00
}

/// `isBlockedAddress`.
pub(super) fn blocked(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => blocked_v4(a.octets()),
        IpAddr::V6(a) => blocked_v6(a.segments()),
    }
}

/// `assertPublicUrl`.
async fn assert_public(url: &url::Url, allow_http: bool) -> Result<(), FetchFailed> {
    let scheme = url.scheme();
    if scheme != "https" && !(allow_http && scheme == "http") {
        return Err(FetchFailed(format!("{scheme}: URLs are not allowed")));
    }
    let addrs: Vec<IpAddr> = match url.host() {
        Some(url::Host::Ipv4(a)) => vec![IpAddr::V4(a)],
        Some(url::Host::Ipv6(a)) => vec![IpAddr::V6(a)],
        Some(url::Host::Domain(d)) => {
            let port = url.port_or_known_default().unwrap_or(443);
            match tokio::net::lookup_host((d, port)).await {
                Ok(it) => it.map(|s| s.ip()).collect(),
                Err(_) => vec![],
            }
        }
        None => vec![],
    };
    let host = url.host_str().unwrap_or("");
    if addrs.is_empty() {
        return Err(FetchFailed(format!("{host} did not resolve")));
    }
    if addrs.iter().any(blocked) {
        return Err(FetchFailed(format!("{host} is not a public address")));
    }
    Ok(())
}

pub(super) struct Opts<'a> {
    pub headers: &'a [(&'a str, String)],
    pub timeout: Duration,
    pub max_redirects: usize,
    pub allow_http: bool,
}

/// `safeFetch(url, { method, headers, body, timeoutMs })`: only GET and HEAD follow redirects;
/// the body goes on the first hop only.
pub(super) async fn safe_send(method: &str, raw: &str, body: Option<&str>, o: &Opts<'_>) -> Result<Fetched, FetchFailed> {
    let deadline = tokio::time::Instant::now() + o.timeout;
    let mut url = url::Url::parse(raw).map_err(|e| FetchFailed(e.to_string()))?;
    let origin = url.origin();
    let m = reqwest::Method::from_bytes(method.to_ascii_uppercase().as_bytes()).map_err(|e| FetchFailed(e.to_string()))?;
    let follows = m == reqwest::Method::GET || m == reqwest::Method::HEAD;
    let mut hop = 0;
    loop {
        assert_public(&url, o.allow_http).await?;
        super::sent_out::mark_method(&m);
        let mut req = client().request(m.clone(), url.as_str());
        if url.origin() == origin {
            for (k, v) in o.headers {
                req = req.header(*k, v);
            }
        }
        if let (Some(b), 0) = (body, hop) {
            req = req.body(b.to_string());
        }
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        let res = tokio::time::timeout(left, req.send()).await.map_err(|_| FetchFailed("timeout".into()))?.map_err(|e| FetchFailed(e.to_string()))?;
        let status = res.status().as_u16();
        let location = res.headers().get("location").and_then(|l| l.to_str().ok()).map(str::to_string);
        match (follows && matches!(status, 301 | 302 | 303 | 307 | 308), location) {
            (true, Some(loc)) => {
                if hop >= o.max_redirects {
                    return Err(FetchFailed("too many redirects".into()));
                }
                url = url.join(&loc).map_err(|e| FetchFailed(e.to_string()))?;
                hop += 1;
            }
            _ => return Ok(Fetched { status, content_length: res.content_length(), res }),
        }
    }
}

/// A plain request that never follows a redirect (a trusted origin or a fixed partner API).
pub(super) async fn plain_send(method: &str, raw: &str, body: Option<&str>, o: &Opts<'_>) -> Result<Fetched, FetchFailed> {
    let m = reqwest::Method::from_bytes(method.to_ascii_uppercase().as_bytes()).map_err(|e| FetchFailed(e.to_string()))?;
    super::sent_out::mark_method(&m);
    let mut req = client().request(m, raw);
    for (k, v) in o.headers {
        req = req.header(*k, v);
    }
    if let Some(b) = body {
        req = req.body(b.to_string());
    }
    let res = tokio::time::timeout(o.timeout, req.send()).await.map_err(|_| FetchFailed("timeout".into()))?.map_err(|e| FetchFailed(e.to_string()))?;
    Ok(Fetched { status: res.status().as_u16(), content_length: res.content_length(), res })
}

/// A merchant-address request: plain when `href`'s origin is in the `trusted_env` list, else
/// `safe_send`.
pub(super) async fn merchant_send(method: &str, href: &str, body: Option<&str>, headers: &[(&str, String)], trusted_env: &str, timeout_ms: u64) -> Result<Fetched, FetchFailed> {
    let trusted = trusted_origins(std::env::var(trusted_env).ok().as_deref());
    let origin = url::Url::parse(href).map(|u| u.origin().ascii_serialization()).unwrap_or_default();
    let opts = Opts { headers, timeout: Duration::from_millis(timeout_ms), max_redirects: 3, allow_http: false };
    if trusted.contains(&origin) { plain_send(method, href, body, &opts).await } else { safe_send(method, href, body, &opts).await }
}

/// `readCapped(res, max)`: the body, or None past `max` bytes.
pub(super) async fn read_capped(mut f: Fetched, max: u64) -> Option<Vec<u8>> {
    if f.content_length.is_some_and(|n| n > max) {
        return None;
    }
    let mut out = Vec::new();
    loop {
        match f.res.chunk().await {
            Ok(Some(c)) => {
                out.extend_from_slice(&c);
                if out.len() as u64 > max {
                    return None;
                }
            }
            Ok(None) => return Some(out),
            Err(_) => return None,
        }
    }
}

/// The failure codes the merchant-address clients (GrowthBook, Umami) share.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Code {
    Unauthorized,
    NotFound,
    BadRequest,
    Unreachable,
    BadResponse,
}

/// The shared `getJson`/`send` of those clients: a GET to `href` (plain when its origin is in the
/// `trusted_env` list, else `safe_get`), statuses mapped to a `Code`, the body capped and parsed.
pub(super) async fn fetch_json(href: &str, headers: &[(&str, String)], trusted_env: &str, timeout_ms: u64, max: u64) -> Result<serde_json::Value, Code> {
    let fetched = merchant_send("GET", href, None, headers, trusted_env, timeout_ms).await.map_err(|_| Code::Unreachable)?;
    match fetched.status {
        401 | 403 => return Err(Code::Unauthorized),
        404 => return Err(Code::NotFound),
        400 => return Err(Code::BadRequest),
        200..=299 => {}
        n if n >= 500 => return Err(Code::Unreachable),
        _ => return Err(Code::BadResponse),
    }
    let bytes = read_capped(fetched, max).await.ok_or(Code::BadResponse)?;
    json_of(&bytes).ok_or(Code::BadResponse)
}

/// `new TextDecoder().decode(bytes)` then `JSON.parse`: a leading BOM is dropped, bad UTF-8
/// becomes U+FFFD (which JSON then refuses only inside structure, as in JS).
pub(super) fn json_of(bytes: &[u8]) -> Option<serde_json::Value> {
    let text = String::from_utf8_lossy(bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    serde_json::from_str(text).ok()
}

/// `new URL(s).origin` for each comma-separated entry (`parseTrustedOrigins`), bad ones dropped.
pub(super) fn trusted_origins(raw: Option<&str>) -> Vec<String> {
    raw.unwrap_or("")
        .split(',')
        .filter_map(|s| url::Url::parse(s.trim()).ok())
        .map(|u| u.origin().ascii_serialization())
        .filter(|o| o != "null")
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_like_ts() {
        for ip in ["127.0.0.1", "10.1.2.3", "100.64.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "203.0.113.9", "::1", "::", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "2002:0a00:0001::1", "64:ff9b::1"] {
            assert!(blocked(&ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700::1111", "::ffff:8.8.8.8"] {
            assert!(!blocked(&ip.parse().unwrap()), "{ip}");
        }
        assert_eq!(trusted_origins(Some("http://127.0.0.1:4700/x, nope")), vec!["http://127.0.0.1:4700".to_string()]);
    }
}
