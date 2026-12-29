//! The feed's per-IP limit, shared with Next: packages/core/src/rate-limit (checkRateLimit,
//! createRedisRateLimitStore, clientIp) on the same Redis/Dragonfly sorted set
//! `ratelimit:product-feed:ip:<ip>`, so Rust and Next count the same requests.
//! A tiny blocking RESP client (no new crates); one cached connection, run off the async threads.
use crate::AnyErr;
use axum::http::HeaderMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub(crate) struct Verdict {
    pub ok: bool,
    pub retry_after_secs: i64,
}

static CONN: Mutex<Option<BufReader<TcpStream>>> = Mutex::new(None);

/// clientIp(headers) with no peer: `cf-connecting-ip` only when TRUSTED_PROXY=cloudflare,
/// else every request shares the `unknown` bucket (as Next's route handler does today).
/// `headers` is None while the dispatcher does not pass them (then always `unknown`).
pub(crate) fn client_ip(headers: Option<&HeaderMap>) -> String {
    let cloudflare = std::env::var("TRUSTED_PROXY")
        .map(|v| v.trim().eq_ignore_ascii_case("cloudflare"))
        .unwrap_or(false);
    if let (true, Some(headers)) = (cloudflare, headers) {
        if let Some(v) = headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()) {
            let v = v.trim();
            if !v.is_empty() && v.len() <= 64 && v.bytes().all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.') {
                return if v.starts_with("::ffff:") && v.contains('.') { v[7..].to_string() } else { v.to_string() };
            }
        }
    }
    "unknown".into()
}

/// redis://[user:pass@]host[:port][/db] from REDIS_URL (local Dragonfly by default).
fn target() -> (String, Option<(String, String)>, Option<String>) {
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://localhost:6379".into());
    let rest = url.split_once("://").map(|x| x.1).unwrap_or(&url);
    let (auth, hostpart) = match rest.rsplit_once('@') {
        Some((a, h)) => (Some(a), h),
        None => (None, rest),
    };
    let (hostport, db) = match hostpart.split_once('/') {
        Some((h, d)) if !d.is_empty() => (h, Some(d.to_string())),
        Some((h, _)) => (h, None),
        None => (hostpart, None),
    };
    let addr = if hostport.contains(':') { hostport.to_string() } else { format!("{hostport}:6379") };
    let auth = auth.map(|a| match a.split_once(':') {
        Some((u, p)) => (if u.is_empty() { "default".to_string() } else { u.to_string() }, p.to_string()),
        None => ("default".to_string(), a.to_string()),
    });
    (addr, auth, db)
}

enum Reply {
    Int(i64),
    Bulk(Option<String>),
    Array(Vec<Reply>),
    Ok,
}

fn read_reply(r: &mut BufReader<TcpStream>) -> Result<Reply, AnyErr> {
    let mut line = String::new();
    r.read_line(&mut line)?;
    let line = line.trim_end_matches("\r\n");
    let (kind, rest) = line.split_at(1.min(line.len()));
    match kind {
        "+" => Ok(Reply::Ok),
        "-" => Err(format!("redis: {rest}").into()),
        ":" => Ok(Reply::Int(rest.parse()?)),
        "$" => {
            let n: i64 = rest.parse()?;
            if n < 0 {
                return Ok(Reply::Bulk(None));
            }
            let mut buf = vec![0u8; n as usize + 2];
            r.read_exact(&mut buf)?;
            buf.truncate(n as usize);
            Ok(Reply::Bulk(Some(String::from_utf8_lossy(&buf).into_owned())))
        }
        "*" => {
            let n: i64 = rest.parse()?;
            let mut items = Vec::new();
            for _ in 0..n.max(0) {
                items.push(read_reply(r)?);
            }
            Ok(Reply::Array(items))
        }
        _ => Err("redis: bad reply".into()),
    }
}

fn command(args: &[&str]) -> Vec<u8> {
    let mut out = format!("*{}\r\n", args.len()).into_bytes();
    for a in args {
        out.extend_from_slice(format!("${}\r\n", a.len()).as_bytes());
        out.extend_from_slice(a.as_bytes());
        out.extend_from_slice(b"\r\n");
    }
    out
}

fn connect() -> Result<BufReader<TcpStream>, AnyErr> {
    let (addr, auth, db) = target();
    let s = TcpStream::connect(&addr)?;
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    s.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut r = BufReader::new(s);
    if let Some((u, p)) = auth {
        r.get_mut().write_all(&command(&["AUTH", &u, &p]))?;
        read_reply(&mut r)?;
    }
    if let Some(d) = db {
        r.get_mut().write_all(&command(&["SELECT", &d]))?;
        read_reply(&mut r)?;
    }
    Ok(r)
}

/// createRedisRateLimitStore.hit + checkRateLimit + retryAfterSeconds.
fn hit_blocking(key: &str, limit: i64, window_ms: i64) -> Result<Verdict, AnyErr> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as i64;
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH)?.subsec_nanos();
    let member = format!("{now}-{:06x}", (nanos ^ std::process::id().rotate_left(11)) & 0xff_ffff);
    let (now_s, min_s, win_s) = (now.to_string(), (now - window_ms).to_string(), window_ms.to_string());
    let mut pipe = Vec::new();
    pipe.extend(command(&["ZREMRANGEBYSCORE", key, "0", &min_s]));
    pipe.extend(command(&["ZADD", key, &now_s, &member]));
    pipe.extend(command(&["ZRANGE", key, "0", "0", "WITHSCORES"]));
    pipe.extend(command(&["ZCARD", key]));
    pipe.extend(command(&["PEXPIRE", key, &win_s]));
    let mut guard = CONN.lock().unwrap();
    let mut attempt = 0;
    let replies = loop {
        if guard.is_none() {
            *guard = Some(connect()?);
        }
        let r = guard.as_mut().unwrap();
        let res: Result<Vec<Reply>, AnyErr> = (|| {
            r.get_mut().write_all(&pipe)?;
            (0..5).map(|_| read_reply(r)).collect()
        })();
        match res {
            Ok(v) => break v,
            Err(e) => {
                *guard = None;
                attempt += 1;
                if attempt > 1 {
                    return Err(e);
                }
            }
        }
    };
    drop(guard);
    let oldest = match &replies[2] {
        Reply::Array(a) if a.len() >= 2 => match &a[1] {
            Reply::Bulk(Some(s)) => s.parse::<f64>().ok().filter(|f| f.is_finite()).map(|f| f as i64),
            _ => None,
        },
        _ => None,
    }
    .unwrap_or(now);
    let count = match &replies[3] {
        Reply::Int(n) => *n,
        _ => 1,
    };
    let ok = count <= limit;
    let retry_ms = if ok { 0 } else { (window_ms - (now - oldest)).max(0) };
    let retry_after_secs = ((retry_ms as f64) / 1000.0).ceil().max(1.0) as i64;
    Ok(Verdict { ok, retry_after_secs })
}

/// rateLimited('product-feed:ip', ip, { limit: 20, windowMs: 60_000 }).
pub(crate) async fn product_feed(ip: String) -> Result<Verdict, AnyErr> {
    let key = format!("ratelimit:product-feed:ip:{ip}");
    tokio::task::spawn_blocking(move || hit_blocking(&key, 20, 60_000)).await?
}

/// `rateLimited(scope, id, rule)` on the key `rateLimitKey(scope, id)` makes: the same sorted set
/// Next counts in, so both servers share one limit.
pub(crate) async fn hit(key: String, limit: i64, window_ms: i64) -> Result<Verdict, AnyErr> {
    tokio::task::spawn_blocking(move || hit_blocking(&key, limit, window_ms)).await?
}
