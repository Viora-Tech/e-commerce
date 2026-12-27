//! Rate limits for `/api/auth/*`, kept in Dragonfly (docs/rust-api-rules.md rule 9). Two layers,
//! in the order TS runs them:
//!
//! 1. The admin route's own limits (`apps/admin/src/app/api/auth/[...all]/route.ts`), which wrap
//!    Better Auth in every environment: sending a sign-in code 10 per IP and 5 per email per
//!    10 minutes, "Continue with Google" 20 per IP per 10 minutes. Same keys and the same sliding
//!    window as core `checkRateLimit` + `createRedisRateLimitStore`, so the Next route and Rust
//!    share one budget. Answer: 429 `{ error }` with `retry-after`.
//! 2. Better Auth's own limiter (`api/rate-limiter`), production only: `/sign-in/email-otp` and
//!    `/email-otp/send-verification-otp` 3 per 60 s and `/sign-in/reviewer-password` 5 per 60 s
//!    (plugin rules), any other `/sign-in*` 3 per 10 s, else 100 per 10 s; a fixed window per
//!    `ip|path`, refused while over `max` with `X-Retry-After`.
//!
//! The admin route's limits apply to the exact endpoint (a trailing slash is a 404 that sends
//! nothing); Better Auth's keys on the path without a trailing slash. With no believable client IP every caller
//! shares one `no-trusted-ip` bucket (stricter than Better Auth, which then skips its limiter).
//! No Redis, or a Redis error, hands the request to TS: the limit is never silently off.
use super::{fallback, Config, Out, Reply, Req};
use crate::redis::Reply as RReply;
use crate::AppState;

const OTP_SEND: &str = "/email-otp/send-verification-otp";
const SOCIAL: &str = "/sign-in/social";
const TEN_MIN: i64 = 10 * 60 * 1000;

fn rule(path: &str) -> (i64, i64) {
    match path {
        "/sign-in/email-otp" | OTP_SEND => (60, 3),
        "/sign-in/reviewer-password" => (60, 5),
        p if p.starts_with("/sign-in") || p.starts_with("/sign-up") || p.starts_with("/change-password") || p.starts_with("/change-email") => (10, 3),
        _ => (10, 100),
    }
}

/// core `cleanAddress`: trimmed, at most 64 hex/colon/dot characters, `::ffff:` dropped.
pub(super) fn clean_address(raw: Option<&str>) -> Option<String> {
    let v = raw?.trim();
    if v.is_empty() || v.len() > 64 || !v.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.') {
        return None;
    }
    Some(if v.starts_with("::ffff:") && v.contains('.') { v["::ffff:".len()..].to_string() } else { v.to_string() })
}

/// The path the limits key on: no trailing slash.
pub fn normalised(path: &str) -> &str {
    let p = path.trim_end_matches('/');
    if p.is_empty() {
        "/"
    } else {
        p
    }
}

/// `Ok((Some(429), _))` when over a limit, `Ok((None, counted))` to go on (`counted`: the admin
/// route's limits took this request), `Err(fallback)` without Redis.
pub async fn check(st: &AppState, cfg: &Config, req: &Req) -> Result<(Option<Reply>, bool), Out> {
    let path = normalised(&req.path);
    let post = req.method == axum::http::Method::POST;
    // The Next route matches the exact endpoint (`endsWith`); a trailing-slash path is a 404
    // that sends nothing, so it is not counted against the caller's code sends.
    let route_rule = post && path == req.path && (path == OTP_SEND || path == SOCIAL);
    let ba_rule = cfg.rate_limit && cfg.cloudflare;
    if !route_rule && !ba_rule {
        return Ok((None, false));
    }
    let Some(redis) = st.redis.as_ref() else { return Err(fallback("no REDIS_URL (auth rate limit)")) };
    // core `clientIp`: the Cloudflare header when trusted, else the peer, which the admin route
    // never passes ('unknown').
    let cf = if cfg.cloudflare { clean_address(req.header("cf-connecting-ip")) } else { None };
    if route_rule {
        let ip = cf.clone().unwrap_or_else(|| "unknown".into());
        let mut checks: Vec<(String, i64)> = Vec::new();
        if path == SOCIAL {
            checks.push((format!("ratelimit:admin-social-sign-in:ip:{ip}"), 20));
        } else {
            checks.push((format!("ratelimit:admin-otp-send:ip:{ip}"), 10));
            let email = req.body.as_ref().and_then(|b| b.get("email")).and_then(|v| v.as_str()).map(|e| e.trim().to_lowercase());
            if let Some(e) = email.filter(|e| !e.is_empty()) {
                checks.push((format!("ratelimit:admin-otp-send:email:{e}"), 5));
            }
        }
        // One at a time like the route: a refusal by IP does not count against the email.
        for (key, max) in checks {
            if let Some(retry_ms) = sliding(redis, &key, max, TEN_MIN).await.map_err(|e| fallback(super::store::internal("auth rate limit", e)))? {
                let secs = ((retry_ms + 999) / 1000).max(1);
                let mut r = Reply::new().json(serde_json::json!({ "error": "Too many attempts. Please wait and try again." }));
                r.status = 429;
                r.headers.push(("retry-after", secs.to_string()));
                return Ok((Some(r), true));
            }
        }
    }
    if !ba_rule {
        return Ok((None, route_rule));
    }
    let ip = cf.unwrap_or_else(|| "no-trusted-ip".into());
    let (window, max) = rule(path);
    let key = format!("ba-ratelimit:{ip}|{path}");
    let cmds = vec![
        vec!["SET".to_string(), key.clone(), "0".into(), "PX".into(), (window * 1000).to_string(), "NX".into()],
        vec!["INCR".to_string(), key.clone()],
        vec!["PTTL".to_string(), key],
    ];
    let replies = redis.pipeline(&cmds).await.map_err(|e| fallback(super::store::internal("auth rate limit", e)))?;
    let count = match replies.get(1) {
        Some(RReply::Int(n)) => *n,
        _ => return Err(fallback("auth rate limit: bad reply")),
    };
    if count <= max {
        return Ok((None, route_rule));
    }
    let ttl = match replies.get(2) {
        Some(RReply::Int(n)) if *n > 0 => *n,
        _ => window * 1000,
    };
    let mut r = Reply::new().json(serde_json::json!({ "message": "Too many requests. Please try again later." }));
    r.status = 429;
    r.headers.push(("x-retry-after", ((ttl + 999) / 1000).to_string()));
    Ok((Some(r), route_rule))
}

/// core `checkRateLimit` over `createRedisRateLimitStore` (a sorted set of hits per key):
/// `Ok(None)` inside the limit, `Ok(Some(retry ms))` over it.
pub async fn sliding(redis: &crate::redis::Redis, key: &str, max: i64, window: i64) -> Result<Option<i64>, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let member = format!("{now}-{}", super::store::random_string(6, super::store::LOWER_DIGITS));
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.to_string(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.to_string(), now.to_string(), member],
        vec!["ZRANGE".into(), key.to_string(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.to_string()],
        vec!["PEXPIRE".into(), key.to_string(), window.to_string()],
    ];
    let r = redis.pipeline(&cmds).await.map_err(|e| e.to_string())?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, RReply::Err(_))) {
        return Err("bad limit reply".into());
    }
    let count = match &r[3] {
        RReply::Int(n) => *n,
        _ => 1,
    };
    if count <= max {
        return Ok(None);
    }
    let oldest = match &r[2] {
        RReply::Arr(Some(a)) if a.len() >= 2 => match &a[1] {
            RReply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|s| s.parse::<f64>().ok()).filter(|f| f.is_finite()).map(|f| f as i64).unwrap_or(now),
            _ => now,
        },
        _ => now,
    };
    Ok(Some((window - (now - oldest)).max(0)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_and_paths() {
        assert_eq!(clean_address(Some(" ::ffff:1.2.3.4 ")).as_deref(), Some("1.2.3.4"));
        assert_eq!(clean_address(Some("2001:db8::1")).as_deref(), Some("2001:db8::1"));
        assert_eq!(clean_address(Some("1.2.3.4, 5.6.7.8")), None);
        assert_eq!(clean_address(Some("")), None);
        assert_eq!(normalised("/email-otp/send-verification-otp/"), OTP_SEND);
        assert_eq!(normalised("/"), "/");
        assert_eq!(rule(normalised("/sign-in/email-otp//")), (60, 3));
    }
}
