//! A small Redis (Dragonfly) client for the delivery quote: GET, SET EX, INCR, EXPIRE (the
//! `@commerce/queue` cache calls `checkoutDelivery` makes). RESP2 copied from api-rs/src/redis.rs
//! (same author, same repo). One connection, reconnected after an error, short timeouts. Like
//! TS `cacheGet` / `cacheSet`, a Redis failure reads as a miss and a write that fails is ignored.
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::Mutex;

const TIMEOUT: Duration = Duration::from_millis(1500);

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

/// The shared client from `REDIS_URL` (None when unset or not `redis://`).
pub fn shared() -> Option<&'static Redis> {
    static R: OnceLock<Option<Redis>> = OnceLock::new();
    R.get_or_init(|| std::env::var("REDIS_URL").ok().and_then(|u| Redis::from_url(&u))).as_ref()
}

impl Redis {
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

    /// `cacheGet`: the stored text, None on a miss or any error.
    pub async fn get(&self, key: &str) -> Option<String> {
        match self.pipeline(&[vec!["GET".into(), key.into()]]).await.ok()?.pop()? {
            Reply::Str(Some(b)) => String::from_utf8(b).ok(),
            _ => None,
        }
    }

    /// `cacheSet` (`SET key value EX ttl`), errors ignored.
    pub async fn set_ex(&self, key: &str, value: &str, ttl: u64) {
        let _ = self.pipeline(&[vec!["SET".into(), key.into(), value.into(), "EX".into(), ttl.to_string()]]).await;
    }

    /// `cacheIncr`: INCR, and EXPIRE on the first count.
    pub async fn incr(&self, key: &str, ttl: u64) -> Option<i64> {
        let n = match self.pipeline(&[vec!["INCR".into(), key.into()]]).await.ok()?.pop()? {
            Reply::Int(n) => n,
            _ => return None,
        };
        if n == 1 {
            let _ = self.pipeline(&[vec!["EXPIRE".into(), key.into(), ttl.to_string()]]).await;
        }
        Some(n)
    }
}

fn encode(cmd: &[String], buf: &mut Vec<u8>) {
    buf.extend_from_slice(format!("*{}\r\n", cmd.len()).as_bytes());
    for a in cmd {
        buf.extend_from_slice(format!("${}\r\n", a.len()).as_bytes());
        buf.extend_from_slice(a.as_bytes());
        buf.extend_from_slice(b"\r\n");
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

