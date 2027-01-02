//! `listenStorefrontCache` (packages/db/src/storefront-cache.ts) for the worker's two listeners,
//! edge purge and storefront warm-up (apps/worker/src/edge-purge.ts, storefront-warmup.ts): one
//! dedicated connection that runs `LISTEN storefront_cache`, named `storefront-cache-v2` like every
//! other listener so the trigger (0115 + 0303) sends `<store id>`, `<store id>:soft` or
//! `<store id>:stock`; a storefront process announces its start with `storefront-start`.
//! Reconnects with backoff (1 s doubling to 30 s) for as long as the process runs and reports every
//! loss. Same as apps/storefront-rs `platform/store_changes.rs`, plus the start event.
//!
//! TS opens one connection per listener; here both listeners share one (`Event`s go to each).
use futures_util::stream::poll_fn;
use futures_util::StreamExt;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_postgres::{AsyncMessage, NoTls};

pub const CHANNEL: &str = "storefront_cache";
pub const LISTENER_NAME: &str = "storefront-cache-v2";
/// `STOREFRONT_START_PAYLOAD`: sent by a storefront process when it starts; not a store id.
pub const START_PAYLOAD: &str = "storefront-start";

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Hard,
    Soft,
    Stock,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// `onLive`: listening (again); anything before this may have been missed.
    Live,
    /// `onLost`: the connection dropped or never got live; changes are missed until `Live`.
    Lost,
    /// `onChange`: a write to a rendered table of this store committed (id as sent, lower or upper case).
    Change(String, Kind),
    /// `onStorefrontStart`.
    StorefrontStart,
}

/// `parseStorefrontCachePayload`: None for anything that is not one of ours.
pub fn parse(payload: &str) -> Option<(String, Kind)> {
    let (id, kind) = if let Some(id) = payload.strip_suffix(":soft") {
        (id, Kind::Soft)
    } else if let Some(id) = payload.strip_suffix(":stock") {
        (id, Kind::Stock)
    } else {
        (payload, Kind::Hard)
    };
    is_uuid(id).then(|| (id.to_string(), kind))
}

/// The TS regex `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`.
fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() })
}

/// What one notification payload means (the `onnotify` handler).
pub fn event_for(payload: &str) -> Option<Event> {
    if payload == START_PAYLOAD {
        return Some(Event::StorefrontStart);
    }
    parse(payload).map(|(id, kind)| Event::Change(id, kind))
}

/// Runs forever: connect, LISTEN, pass each event to `on`, reconnect after a drop.
pub async fn run(mut cfg: tokio_postgres::Config, on: impl Fn(Event) + Send + 'static) {
    cfg.application_name(LISTENER_NAME);
    // Notice a half-open connection in about a minute, not the OS default of two hours.
    cfg.keepalives(true).keepalives_idle(Duration::from_secs(30));
    let mut retry = Duration::from_secs(1);
    loop {
        match listen_once(&cfg, &on).await {
            Ok(()) => retry = Duration::from_secs(1),
            Err(e) => eprintln!("worker-rs: store-changes listener: {e}"),
        }
        on(Event::Lost);
        tokio::time::sleep(retry).await;
        retry = (retry * 2).min(Duration::from_secs(30));
    }
}

/// One connection's life. Ok when a live connection ends, Err when it never got live.
async fn listen_once(cfg: &tokio_postgres::Config, on: &impl Fn(Event)) -> anyhow::Result<()> {
    let (client, mut conn) = cfg.connect(NoTls).await?;
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    // The connection must be polled for the LISTEN to complete and for notifications to arrive.
    let driver = tokio::spawn(async move {
        let mut stream = poll_fn(move |cx| conn.poll_message(cx));
        while let Some(msg) = stream.next().await {
            match msg {
                Ok(AsyncMessage::Notification(n)) if n.channel() == CHANNEL => {
                    if tx.send(n.payload().to_string()).is_err() {
                        break;
                    }
                }
                Ok(_) => {}
                Err(e) => {
                    eprintln!("worker-rs: store-changes connection error: {e}");
                    break;
                }
            }
        }
    });
    if let Err(e) = client.batch_execute(&format!("listen {CHANNEL}")).await {
        driver.abort();
        return Err(e.into());
    }
    on(Event::Live);
    while let Some(payload) = rx.recv().await {
        if let Some(ev) = event_for(&payload) {
            on(ev);
        }
    }
    drop(client);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_payloads_like_ts() {
        let id = "0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b";
        assert_eq!(event_for(id), Some(Event::Change(id.into(), Kind::Hard)));
        assert_eq!(event_for(&format!("{id}:soft")), Some(Event::Change(id.into(), Kind::Soft)));
        assert_eq!(event_for(&format!("{id}:stock")), Some(Event::Change(id.into(), Kind::Stock)));
        assert_eq!(event_for(&id.to_uppercase()), Some(Event::Change(id.to_uppercase(), Kind::Hard)));
        assert_eq!(event_for(START_PAYLOAD), Some(Event::StorefrontStart));
        assert_eq!(event_for("0190a8f21c2d7e3f8a4b5c6d7e8f9a0b"), None);
        assert_eq!(event_for(&format!("{id}:other")), None);
        assert_eq!(event_for("{0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0}"), None);
    }
}
