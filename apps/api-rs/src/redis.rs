//! A small Redis (Dragonfly) client: just enough RESP2 for the dashboard's visitor counts
//! (`PFCOUNT`), read exactly like `packages/queue/src/visitors.ts` (`liveVisitors`,
//! `dailyVisitors`). One connection, reconnected after an error, every round trip under a short
//! timeout. Like TS, a failure reads as zeros (the dashboard shows zeros until Redis is back).
use chrono::{DateTime, Utc};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::Mutex;

const TIMEOUT: Duration = Duration::from_millis(1500);
pub const LIVE_MINUTES: i64 = 30;
const NOW_MINUTES: usize = 5;

pub struct Redis {
    host: String,
    port: u16,
    user: Option<String>,
    pass: Option<String>,
    db: Option<String>,
    conn: Mutex<Option<BufReader<TcpStream>>>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Reply {
    Int(i64),
    Str(Option<Vec<u8>>),
    Status(String),
    Err(String),
    Arr(Option<Vec<Reply>>),
}

impl Reply {
    /// ioredis `typeof v === 'number' ? v : Number(v) || 0`.
    fn number(&self) -> i64 {
        match self {
            Reply::Int(n) => *n,
            Reply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0),
            _ => 0,
        }
    }
}

/// `{visitors}:<store>:<minute>` (`visitorsKey`).
pub fn minute_key(store: &str, minute: i64) -> String {
    format!("{{visitors}}:{store}:{minute}")
}
/// `{visitors}:<store>:d:<YYYY-MM-DD>` (`visitorsDayKey`).
pub fn day_key(store: &str, day: &str) -> String {
    format!("{{visitors}}:{store}:d:{day}")
}

pub struct Live {
    pub last30: i64,
    pub now: i64,
    pub per_minute: Vec<i64>,
}

impl Redis {
    /// `redis://[user:pass@]host[:port][/db]`; None for anything else (rediss: TLS not here).
    pub fn from_url(url: &str) -> Option<Redis> {
        let rest = url.strip_prefix("redis://")?;
        let (auth, hostpart) = match rest.rsplit_once('@') {
            Some((a, h)) => (Some(a), h),
            None => (None, rest),
        };
        let (hostport, db) = match hostpart.split_once('/') {
            Some((h, d)) => (h, Some(d.split('?').next().unwrap_or("").to_string()).filter(|d| !d.is_empty() && d != "0")),
            None => (hostpart.split('?').next().unwrap_or(""), None),
        };
        let (host, port) = match hostport.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), p.parse().ok()?),
            None => (hostport.to_string(), 6379),
        };
        let dec = |s: &str| percent_encoding::percent_decode_str(s).decode_utf8_lossy().into_owned();
        let (user, pass) = match auth {
            None => (None, None),
            Some(a) => match a.split_once(':') {
                Some((u, p)) => (Some(dec(u)).filter(|u| !u.is_empty()), Some(dec(p))),
                None => (Some(dec(a)).filter(|u| !u.is_empty()), None),
            },
        };
        Some(Redis { host, port, user, pass, db, conn: Mutex::new(None) })
    }

    async fn connect(&self) -> std::io::Result<BufReader<TcpStream>> {
        let s = TcpStream::connect((self.host.as_str(), self.port)).await?;
        s.set_nodelay(true).ok();
        let mut c = BufReader::new(s);
        let mut hello: Vec<Vec<String>> = Vec::new();
        if let Some(p) = &self.pass {
            match &self.user {
                Some(u) => hello.push(vec!["AUTH".into(), u.clone(), p.clone()]),
                None => hello.push(vec!["AUTH".into(), p.clone()]),
            }
        }
        if let Some(d) = &self.db {
            hello.push(vec!["SELECT".into(), d.clone()]);
        }
        if !hello.is_empty() {
            let replies = round_trip(&mut c, &hello).await?;
            if let Some(Reply::Err(e)) = replies.iter().find(|r| matches!(r, Reply::Err(_))) {
                return Err(std::io::Error::other(e.clone()));
            }
        }
        Ok(c)
    }

    /// Sends `cmds` pipelined and reads one reply each. One retry on a fresh connection.
    pub async fn pipeline(&self, cmds: &[Vec<String>]) -> std::io::Result<Vec<Reply>> {
        let mut guard = self.conn.lock().await;
        for attempt in 0..2 {
            if guard.is_none() {
                *guard = Some(tokio::time::timeout(TIMEOUT, self.connect()).await.map_err(std::io::Error::other)??);
            }
            let c = guard.as_mut().expect("conn");
            match tokio::time::timeout(TIMEOUT, round_trip(c, cmds)).await {
                Ok(Ok(r)) => return Ok(r),
                Ok(Err(e)) if attempt == 1 => {
                    *guard = None;
                    return Err(e);
                }
                Err(e) if attempt == 1 => {
                    *guard = None;
                    return Err(std::io::Error::other(e));
                }
                _ => *guard = None,
            }
        }
        Err(std::io::Error::other("unreachable"))
    }

    /// `liveVisitors`: per-minute uniques for the last 30 minutes, the union, the last 5.
    pub async fn live(&self, store: &str, now: DateTime<Utc>) -> Live {
        let current = now.timestamp_millis().div_euclid(60_000);
        let keys: Vec<String> =
            (0..LIVE_MINUTES).map(|i| minute_key(store, current - (LIVE_MINUTES - 1) + i)).collect();
        let mut cmds: Vec<Vec<String>> = keys.iter().map(|k| vec!["PFCOUNT".into(), k.clone()]).collect();
        cmds.push(std::iter::once("PFCOUNT".to_string()).chain(keys.iter().cloned()).collect());
        cmds.push(std::iter::once("PFCOUNT".to_string()).chain(keys[keys.len() - NOW_MINUTES..].iter().cloned()).collect());
        match self.pipeline(&cmds).await {
            Ok(r) if r.len() == cmds.len() => {
                let n: Vec<i64> = r.iter().map(Reply::number).collect();
                Live { per_minute: n[..LIVE_MINUTES as usize].to_vec(), last30: n[LIVE_MINUTES as usize], now: n[LIVE_MINUTES as usize + 1] }
            }
            // Connection lost: TS's catch gives zeros. (A failing command inside MULTI comes back
            // as an error element, which TS reads as 0, like `Reply::number`.)
            _ => Live { last30: 0, now: 0, per_minute: vec![0; LIVE_MINUTES as usize] },
        }
    }

    /// `dailyVisitors`: uniques per IST day and the union over the span.
    pub async fn daily(&self, store: &str, days: &[String]) -> (Vec<i64>, i64) {
        let empty = (vec![0; days.len()], 0);
        if days.is_empty() {
            return empty;
        }
        let keys: Vec<String> = days.iter().map(|d| day_key(store, d)).collect();
        let mut cmds: Vec<Vec<String>> = keys.iter().map(|k| vec!["PFCOUNT".into(), k.clone()]).collect();
        cmds.push(std::iter::once("PFCOUNT".to_string()).chain(keys.iter().cloned()).collect());
        match self.pipeline(&cmds).await {
            Ok(r) if r.len() == cmds.len() => {
                let n: Vec<i64> = r.iter().map(Reply::number).collect();
                (n[..days.len()].to_vec(), n[days.len()])
            }
            _ => empty,
        }
    }
}

fn encode(cmd: &[String], out: &mut Vec<u8>) {
    out.extend_from_slice(format!("*{}\r\n", cmd.len()).as_bytes());
    for a in cmd {
        out.extend_from_slice(format!("${}\r\n", a.len()).as_bytes());
        out.extend_from_slice(a.as_bytes());
        out.extend_from_slice(b"\r\n");
    }
}

async fn round_trip(c: &mut BufReader<TcpStream>, cmds: &[Vec<String>]) -> std::io::Result<Vec<Reply>> {
    let mut buf = Vec::new();
    for cmd in cmds {
        encode(cmd, &mut buf);
    }
    c.get_mut().write_all(&buf).await?;
    let mut out = Vec::with_capacity(cmds.len());
    for _ in cmds {
        out.push(read_reply(c).await?);
    }
    Ok(out)
}

async fn read_line(c: &mut BufReader<TcpStream>) -> std::io::Result<String> {
    let mut line = String::new();
    let n = c.read_line(&mut line).await?;
    if n == 0 {
        return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "redis closed"));
    }
    Ok(line.trim_end_matches(['\r', '\n']).to_string())
}

fn read_reply(c: &mut BufReader<TcpStream>) -> std::pin::Pin<Box<dyn std::future::Future<Output = std::io::Result<Reply>> + Send + '_>> {
    Box::pin(async move {
        let line = read_line(c).await?;
        let bad = || std::io::Error::new(std::io::ErrorKind::InvalidData, "bad redis reply");
        let (t, rest) = line.split_at(1.min(line.len()));
        match t {
            "+" => Ok(Reply::Status(rest.to_string())),
            "-" => Ok(Reply::Err(rest.to_string())),
            ":" => rest.parse().map(Reply::Int).map_err(|_| bad()),
            "$" => {
                let n: i64 = rest.parse().map_err(|_| bad())?;
                if n < 0 {
                    return Ok(Reply::Str(None));
                }
                let mut b = vec![0u8; n as usize + 2];
                c.read_exact(&mut b).await?;
                b.truncate(n as usize);
                Ok(Reply::Str(Some(b)))
            }
            "*" => {
                let n: i64 = rest.parse().map_err(|_| bad())?;
                if n < 0 {
                    return Ok(Reply::Arr(None));
                }
                let mut v = Vec::with_capacity(n as usize);
                for _ in 0..n {
                    v.push(read_reply(c).await?);
                }
                Ok(Reply::Arr(Some(v)))
            }
            _ => Err(bad()),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_urls() {
        let r = Redis::from_url("redis://127.0.0.1:6379").unwrap();
        assert_eq!((r.host.as_str(), r.port, r.pass.is_none(), r.db.is_none()), ("127.0.0.1", 6379, true, true));
        let r = Redis::from_url("redis://default:p%40ss@cache:6380/2").unwrap();
        assert_eq!((r.user.as_deref(), r.pass.as_deref(), r.db.as_deref(), r.port), (Some("default"), Some("p@ss"), Some("2"), 6380));
        let r = Redis::from_url("redis://:secret@h").unwrap();
        assert_eq!((r.user.as_deref(), r.pass.as_deref(), r.port), (None, Some("secret"), 6379));
        assert!(Redis::from_url("rediss://h").is_none());
        assert_eq!(minute_key("s", 5), "{visitors}:s:5");
        assert_eq!(day_key("s", "2026-12-24"), "{visitors}:s:d:2026-12-24");
    }
}
