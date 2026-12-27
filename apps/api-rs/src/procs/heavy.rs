//! `heavy(action)` (procedures/heavy.ts): the per-store budget on the costliest admin actions,
//! read and recorded exactly like core `checkRateLimit` with `createRedisRateLimitStore` — one
//! sorted set per `ratelimit:heavy:<action>:<store>`, member per hit, score the hit's time.
//! No Redis (or a Redis error) hands the call back to TS, which owns the budget then.
use super::R;
use crate::redis::Reply;
use crate::rpc::{Out, RpcError};
use crate::Ctx;
use std::sync::atomic::{AtomicU64, Ordering};

/// `HEAVY_ACTION_RULES`: (limit, window ms).
fn rule(action: &str) -> (i64, i64) {
    match action {
        "import" => (20, 60 * 60_000),
        "bulk" => (60, 10 * 60_000),
        "export" => (30, 10 * 60_000),
        "storeData" => (5, 60 * 60_000),
        _ => (30, 60 * 60_000), // documentRead
    }
}

static SEQ: AtomicU64 = AtomicU64::new(0);

/// `${now}-<6 base36 chars>`: unique per hit like TS's random suffix.
fn member(now: i64) -> String {
    let mut x = SEQ.fetch_add(1, Ordering::Relaxed) ^ (std::process::id() as u64) << 20 ^ (now as u64).rotate_left(17);
    let mut s = String::new();
    for _ in 0..6 {
        let d = (x % 36) as u8;
        s.push(if d < 10 { (b'0' + d) as char } else { (b'a' + d - 10) as char });
        x /= 36;
    }
    format!("{now}-{s}")
}

fn int(r: &Reply) -> Option<i64> {
    match r {
        Reply::Int(n) => Some(*n),
        Reply::Str(Some(b)) => std::str::from_utf8(b).ok()?.trim().parse().ok(),
        _ => None,
    }
}

/// Records one hit; refuses with TOO_MANY_REQUESTS once the store has used its budget.
/// Call it after the input is known good (a bad input goes back to TS, which counts it).
pub async fn heavy(ctx: &Ctx<'_>, action: &'static str) -> R<()> {
    let rd = ctx.redis.ok_or_else(|| Out::Fallback("no REDIS_URL (heavy budget)".into()))?;
    let (limit, window) = rule(action);
    let now = chrono::Utc::now().timestamp_millis();
    let key = format!("ratelimit:heavy:{action}:{}", ctx.scope.member.store_id);
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.clone(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.clone(), now.to_string(), member(now)],
        vec!["ZRANGE".into(), key.clone(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.clone()],
        vec!["PEXPIRE".into(), key, window.to_string()],
    ];
    let r = rd.pipeline(&cmds).await.map_err(|e| Out::Fallback(format!("redis: {e}")))?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(Out::Fallback("redis: bad heavy reply".into()));
    }
    let count = int(&r[3]).unwrap_or(1);
    let oldest = match &r[2] {
        Reply::Arr(Some(a)) if a.len() >= 2 => match &a[1] {
            Reply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|s| s.parse::<f64>().ok()).filter(|f| f.is_finite()).map(|f| f as i64).unwrap_or(now),
            _ => now,
        },
        _ => now,
    };
    if count <= limit {
        return Ok(());
    }
    let retry_ms = (window - (now - oldest)).max(0);
    let secs = ((retry_ms + 999) / 1000).max(1);
    let minutes = ((secs + 59) / 60).max(1);
    Err(Out::Err(
        RpcError::new(
            "TOO_MANY_REQUESTS",
            429,
            format!("Your store has done this a lot in a short time. Try again in about {minutes} minute(s)."),
        )
        .with_data(serde_json::json!({ "action": action, "retryAfterSeconds": secs })),
    ))
}

#[cfg(test)]
mod tests {
    #[test]
    fn members_differ() {
        let a = super::member(1_700_000_000_000);
        let b = super::member(1_700_000_000_000);
        assert_ne!(a, b);
        assert!(a.starts_with("1700000000000-") && a.len() == 20);
    }
}
