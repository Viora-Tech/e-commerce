//! Better Auth's own rate limiter (`api/rate-limiter`), kept in Dragonfly instead of process
//! memory (docs/rust-api-rules.md rule 9). Like TS it only runs in production and only when the
//! client IP can be believed: with `TRUSTED_PROXY=none` Better Auth turns IP tracking off and
//! skips the limiter entirely, so does this.
//!
//! Rules (first match): `/sign-in/email-otp` and `/email-otp/send-verification-otp` 3 per 60 s and `/sign-in/reviewer-password` 5 per
//! 60 s (plugin rules), any other `/sign-in*` 3 per 10 s (Better Auth's special rule), else
//! 100 per 10 s. A fixed window per `ip|path`: count from the first hit, refused while
//! `count >= max` with `X-Retry-After` (the same answer as TS).
use super::{Config, Reply, Req};
use crate::AppState;

fn rule(path: &str) -> (i64, i64) {
    match path {
        "/sign-in/email-otp" | "/email-otp/send-verification-otp" => (60, 3),
        "/sign-in/reviewer-password" => (60, 5),
        p if p.starts_with("/sign-in") || p.starts_with("/sign-up") || p.starts_with("/change-password") || p.starts_with("/change-email") => (10, 3),
        _ => (10, 100),
    }
}

/// `Some(429 reply)` when this request is over the limit.
pub async fn check(st: &AppState, cfg: &Config, req: &Req) -> Option<Reply> {
    if !cfg.rate_limit || !cfg.cloudflare {
        return None;
    }
    let ip = req.header("cf-connecting-ip").map(str::trim).filter(|s| !s.is_empty())?;
    let redis = st.redis.as_ref()?;
    let (window, max) = rule(&req.path);
    let key = format!("ba-ratelimit:{ip}|{}", req.path);
    let cmds = vec![
        vec!["SET".to_string(), key.clone(), "0".into(), "PX".into(), (window * 1000).to_string(), "NX".into()],
        vec!["INCR".to_string(), key.clone()],
        vec!["PTTL".to_string(), key],
    ];
    // A Redis failure lets the request through (the limiter is a guard, not a gate), like TS's
    // memory store would never fail.
    let replies = redis.pipeline(&cmds).await.ok()?;
    let count = match replies.get(1) {
        Some(crate::redis::Reply::Int(n)) => *n,
        _ => return None,
    };
    if count <= max {
        return None;
    }
    let ttl = match replies.get(2) {
        Some(crate::redis::Reply::Int(n)) if *n > 0 => *n,
        _ => window * 1000,
    };
    let mut r = Reply::new().json(serde_json::json!({ "message": "Too many requests. Please try again later." }));
    r.status = 429;
    r.headers.push(("x-retry-after", ((ttl + 999) / 1000).to_string()));
    Some(r)
}
