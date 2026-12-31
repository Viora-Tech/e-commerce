//! `GET /api/inbox/stream`: the admin Inbox's live stream (Server-Sent Events), like
//! `apps/admin/src/app/api/inbox/stream/route.ts` with core `inboxStreamResponse`:
//!
//! 1. `inbox.streamAccess` (session, store, `inbox.read`, the Inbox app installed) through the
//!    same `run` as every procedure: UNAUTHORIZED → `401 Unauthorized`, FORBIDDEN →
//!    `403 Forbidden`, any other error → `503 poll`. A hand-back there (TS would have written
//!    something first) also answers `503 poll`: there is no TS route behind this one, and the
//!    client then polls `inbox.sync`, which goes through the normal proxy.
//! 2. No `REDIS_URL`, more than 2,000 open streams, or `SUBSCRIBE inbox:{storeId}` not done in
//!    3 s → `503 poll` (`Retry-After: 30`).
//! 3. The stream: `retry: 3000` + `ready`, then the replay after `Last-Event-ID` (or `?after=`)
//!    from Postgres (`storeReplay`: messages after `replayFloorId`, 5 s early, 200 at most, in a
//!    short store transaction), then the live events, each message sent once (by id), and
//!    `event: ping` every 20 s. Live events published meanwhile wait in the subscriber socket, so
//!    nothing falls between replay and live.
//!
//! One difference: TS keeps one Redis subscriber per process and fans out in memory; here each
//! stream has its own subscriber connection (admin streams are few: one per open Inbox tab).
//! When that connection drops the stream ends, and the browser reconnects with `Last-Event-ID`.
//! Off until something routes `/api/inbox/stream` here (see docs/proxy.md).
use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use futures_util::StreamExt;
use serde_json::{json, Value};

use super::tables::INBOX_MESSAGE as MSG;
use crate::rpc::{encode, Out};
use crate::AppState;

const MAX_STREAMS: usize = 2000;
const SUBSCRIBE_TIMEOUT: Duration = Duration::from_secs(3);
const HEARTBEAT: Duration = Duration::from_secs(20);
const REPLAY_LIMIT: i64 = 200;
const OVERLAP_MS: i64 = 5000;

static STREAMS: AtomicUsize = AtomicUsize::new(0);

/// One open stream in the count; dropped with the stream.
struct Slot;
impl Slot {
    fn take() -> Option<Slot> {
        let mut n = STREAMS.load(Ordering::Relaxed);
        loop {
            if n >= MAX_STREAMS {
                return None;
            }
            match STREAMS.compare_exchange(n, n + 1, Ordering::AcqRel, Ordering::Relaxed) {
                Ok(_) => return Some(Slot),
                Err(now) => n = now,
            }
        }
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        STREAMS.fetch_sub(1, Ordering::AcqRel);
    }
}

fn plain(status: StatusCode, body: &'static str) -> Response {
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = status;
    // `new Response('...')`: a string body is text/plain;charset=UTF-8.
    r.headers_mut().insert("content-type", HeaderValue::from_static("text/plain;charset=UTF-8"));
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `pollInstead()`: 503 that tells the client to poll instead.
fn poll_instead() -> Response {
    let mut r = plain(StatusCode::SERVICE_UNAVAILABLE, "poll");
    r.headers_mut().insert("retry-after", HeaderValue::from_static("30"));
    r.headers_mut().insert("cache-control", HeaderValue::from_static("no-store"));
    r
}

/// `replayFloorId(lastId, 5000)`: the smallest UUIDv7 a message written 5 s before `lastId`
/// could have; None for anything that is not a UUIDv7.
pub fn replay_floor_id(last: Option<&str>) -> Option<String> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").expect("uuid re"));
    let last = last.filter(|l| re.is_match(l))?;
    let hex: String = last.replace('-', "").chars().take(12).collect();
    let ms = i64::from_str_radix(&hex, 16).ok()? - OVERLAP_MS;
    let h = format!("{:012x}", ms.max(0));
    Some(format!("{}-{}-7000-8000-000000000000", &h[..8], &h[8..12]))
}

/// `sseFrame(event)`.
pub fn sse_frame(event: &Value) -> String {
    let id = if event.get("type").and_then(Value::as_str) == Some("message") {
        format!("id: {}\n", message_key(event))
    } else {
        String::new()
    };
    let ty = match event.get("type") {
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
        None => "undefined".into(),
    };
    format!("{id}event: {ty}\ndata: {}\n\n", serde_json::to_string(event).unwrap_or_else(|_| "null".into()))
}

/// `${event.message.id}` as JS prints it.
fn message_key(event: &Value) -> String {
    match event.pointer("/message/id") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) => "null".into(),
        Some(v) => v.to_string(),
        None => "undefined".into(),
    }
}

/// `replayForStore(db, storeId, floorId)` (`storeReplay` in its own store transaction). A failure
/// is swallowed like TS (the live stream still works).
async fn replay(st: &AppState, store_id: &str, floor: Option<String>) -> Vec<Value> {
    let Some(floor) = floor.and_then(|f| f.parse::<uuid::Uuid>().ok()) else { return Vec::new() };
    let Ok(mut client) = st.pool.get().await else { return Vec::new() };
    let Ok(tx) = client.transaction().await else { return Vec::new() };
    if tx.query("select set_config('app.store_id', $1, true)", &[&store_id]).await.is_err() {
        return Vec::new();
    }
    // rust-api-ok: fixed column list, the floor is $1
    let sql = format!(r#"{} where "inbox_message"."id" > $1 order by "inbox_message"."id" asc limit {REPLAY_LIMIT}"#, MSG.select());
    let Ok(rows) = tx.query(&sql, &[&floor]).await else { return Vec::new() };
    let _ = tx.commit().await;
    rows.iter()
        .map(|r| {
            let message = encode(&super::inbox_writes::message_view(r), &mut vec![], &mut vec![]);
            let conversation = message.get("conversationId").cloned().unwrap_or(Value::Null);
            json!({ "type": "message", "conversationId": conversation, "message": message })
        })
        .collect()
}

pub async fn serve(State(st): State<Arc<AppState>>, Query(q): Query<Vec<(String, String)>>, headers: HeaderMap) -> Response {
    // The login check every admin call has (main.rs `rls_gate`): not held by RLS → poll.
    if !crate::RLS.ok(&st.pool).await {
        return poll_instead();
    }
    let store_id = match crate::run(&st, "inbox.streamAccess", &headers, Value::Null).await {
        Out::Ok(v) => match encode(&v, &mut vec![], &mut vec![]).get("storeId").and_then(Value::as_str) {
            Some(s) => s.to_string(),
            None => return poll_instead(),
        },
        Out::Err(e) if e.code == "UNAUTHORIZED" => return plain(StatusCode::UNAUTHORIZED, "Unauthorized"),
        Out::Err(e) if e.code == "FORBIDDEN" => return plain(StatusCode::FORBIDDEN, "Forbidden"),
        Out::Err(_) => return poll_instead(),
        Out::Fallback(why) => {
            crate::gaps::record("api/inbox/stream", &why);
            return poll_instead();
        }
    };
    // `request.headers.get('last-event-id') ?? url.searchParams.get('after')`
    let last = match headers.get("last-event-id") {
        Some(h) => Some(h.to_str().unwrap_or("").to_string()),
        None => q.iter().find(|(k, _)| k == "after").map(|(_, v)| v.clone()),
    };
    let Ok(url) = std::env::var("REDIS_URL") else { return poll_instead() };
    let Ok(client) = ::redis::Client::open(url.as_str()) else { return poll_instead() };
    let Some(slot) = Slot::take() else { return poll_instead() };
    let channel = format!("inbox:{store_id}");
    let subscribed = tokio::time::timeout(SUBSCRIBE_TIMEOUT, async {
        let mut ps = client.get_async_pubsub().await?;
        ps.subscribe(&channel).await?;
        Ok::<_, ::redis::RedisError>(ps)
    })
    .await;
    let pubsub = match subscribed {
        Ok(Ok(ps)) => ps,
        _ => return poll_instead(),
    };

    let (tx, rx) = tokio::sync::mpsc::channel::<String>(256);
    let st2 = st.clone();
    tokio::spawn(async move {
        let _slot = slot;
        let mut sent: HashSet<String> = HashSet::new();
        let push = |event: &Value, sent: &mut HashSet<String>| -> Option<String> {
            if event.get("type").and_then(Value::as_str) == Some("message") && !sent.insert(message_key(event)) {
                return None;
            }
            Some(sse_frame(event))
        };
        if tx.send("retry: 3000\nevent: ready\ndata: {}\n\n".to_string()).await.is_err() {
            return;
        }
        for e in replay(&st2, &store_id, replay_floor_id(last.as_deref())).await {
            if let Some(f) = push(&e, &mut sent) {
                if tx.send(f).await.is_err() {
                    return;
                }
            }
        }
        let mut messages = pubsub.into_on_message();
        let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + HEARTBEAT, HEARTBEAT);
        loop {
            tokio::select! {
                m = messages.next() => {
                    let Some(m) = m else { break };
                    let Ok(raw) = m.get_payload::<String>() else { continue };
                    let Ok(event) = serde_json::from_str::<Value>(&raw) else { continue };
                    if let Some(f) = push(&event, &mut sent) {
                        if tx.send(f).await.is_err() {
                            break;
                        }
                    }
                }
                _ = tick.tick() => {
                    if tx.send("event: ping\ndata: {}\n\n".to_string()).await.is_err() {
                        break;
                    }
                }
                _ = tx.closed() => break,
            }
        }
    });
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|s| (Ok::<_, std::convert::Infallible>(Bytes::from(s)), rx))
    });
    let mut r = Response::new(Body::from_stream(stream));
    let h = r.headers_mut();
    h.insert("content-type", HeaderValue::from_static("text/event-stream; charset=utf-8"));
    // no-transform: proxies (Traefik's compress middleware, Cloudflare) must not buffer or gzip it.
    h.insert("cache-control", HeaderValue::from_static("no-store, no-transform"));
    h.insert("x-accel-buffering", HeaderValue::from_static("no"));
    h.insert("connection", HeaderValue::from_static("keep-alive"));
    h.insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floor_like_ts() {
        // 0x0193e8a0b000 ms - 5000 = 0x0193e8a09c78
        assert_eq!(replay_floor_id(Some("0193e8a0-b000-7abc-8def-0123456789ab")).as_deref(), Some("0193e8a0-9c78-7000-8000-000000000000"));
        assert_eq!(replay_floor_id(Some("00000000-0001-7abc-8def-0123456789ab")).as_deref(), Some("00000000-0000-7000-8000-000000000000"));
        assert_eq!(replay_floor_id(Some("0193e8a0-b000-4abc-8def-0123456789ab")), None);
        assert_eq!(replay_floor_id(Some("")), None);
        assert_eq!(replay_floor_id(None), None);
    }

    #[test]
    fn frames_like_ts() {
        let m = json!({ "type": "message", "conversationId": "c", "message": { "id": "m1", "body": "hé" } });
        assert_eq!(sse_frame(&m), "id: m1\nevent: message\ndata: {\"type\":\"message\",\"conversationId\":\"c\",\"message\":{\"id\":\"m1\",\"body\":\"hé\"}}\n\n");
        let t = json!({ "type": "typing", "conversationId": "c", "sender": "shopper" });
        assert_eq!(sse_frame(&t), "event: typing\ndata: {\"type\":\"typing\",\"conversationId\":\"c\",\"sender\":\"shopper\"}\n\n");
    }
}
