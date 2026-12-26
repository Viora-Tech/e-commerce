//! Inbox live updates (`publishInboxEvents` over `inboxPublisher(REDIS_URL)`): after the call
//! commits, each event is `PUBLISH channel JSON.stringify(event)` on the shared Redis, in order.
//! Like TS a failed publish is logged and skipped (the admin's stream replays from the database
//! on reconnect), and nothing is sent for a call that rolled back.
//!
//! The events ride the after-commit list `bull_writer` already keeps per call: a job on the
//! [`QUEUE`] pseudo-queue carries the channel in `job_id` and the JSON in `data_json`, and
//! `flush_after_commit` hands it to [`publish`] instead of BullMQ.
use serde_json::Value;
use std::time::Duration;
use tokio::sync::Mutex;

use super::bull_writer::{after_commit, OwnedJob};

/// The pseudo-queue name `flush_after_commit` routes here.
pub const QUEUE: &str = "__inbox_publish__";

/// (channel, event): `inbox:{storeId}` for staff, `conv:{conversationId}` for the shopper.
pub type Event = (String, Value);

const TIMEOUT: Duration = Duration::from_millis(1500);

static CONN: Mutex<Option<::redis::aio::MultiplexedConnection>> = Mutex::const_new(None);

/// `publishAfterCommit(context, events)`.
pub fn publish_after_commit(events: Vec<Event>) {
    for (channel, event) in events {
        // `JSON.stringify(event)`: serde keeps the key order (preserve_order) and, like JS,
        // leaves non-ASCII text unescaped.
        let data_json = serde_json::to_string(&event).unwrap_or_else(|_| "null".into());
        after_commit(OwnedJob { queue: QUEUE, name: "publish", data_json, job_id: channel, delay: 0, opts: Vec::new() });
    }
}

async fn conn() -> Result<::redis::aio::MultiplexedConnection, String> {
    let mut slot = CONN.lock().await;
    if let Some(c) = slot.as_ref() {
        return Ok(c.clone());
    }
    // `inboxPublisher(loadEnv(process.env).REDIS_URL)`: the shared Redis, not the queue one.
    let url = std::env::var("REDIS_URL").ok().filter(|u| !u.is_empty()).ok_or("no REDIS_URL")?;
    let client = ::redis::Client::open(url.as_str()).map_err(|e| e.to_string())?;
    let c = tokio::time::timeout(TIMEOUT, client.get_multiplexed_async_connection())
        .await
        .map_err(|_| "Redis connect timed out".to_string())?
        .map_err(|e| e.to_string())?;
    *slot = Some(c.clone());
    Ok(c)
}

/// One `PUBLISH`; best effort like TS (`console.error` and go on).
pub async fn publish(channel: &str, message: &str) {
    let mut c = match conn().await {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[inbox] publish to {channel} skipped: {e}");
            return;
        }
    };
    let cmd = ::redis::cmd("PUBLISH").arg(channel).arg(message).to_owned();
    match tokio::time::timeout(TIMEOUT, cmd.query_async::<i64>(&mut c)).await {
        Ok(Ok(_)) => {}
        Ok(Err(e)) => {
            eprintln!("[inbox] publish to {channel} failed: {e}");
            *CONN.lock().await = None;
        }
        Err(_) => {
            eprintln!("[inbox] publish to {channel} timed out");
            *CONN.lock().await = None;
        }
    }
}
