//! Listens for store changes the way Next's render cache does (`@commerce/db`
//! `listenStorefrontCache`, used by `apps/storefront/src/lib/store-changes.ts`): one dedicated
//! connection that runs `LISTEN storefront_cache`, named `storefront-cache-v2` so the trigger
//! (migrations 0115 + 0303) sends `<store id>`, `<store id>:soft` or `<store id>:stock`.
//! Reconnects with backoff (1 s doubling to 30 s) for as long as the process runs, and reports
//! every loss, so the caller never trusts a dead listener.
use futures_util::stream::poll_fn;
use futures_util::StreamExt;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_postgres::{AsyncMessage, NoTls};
use uuid::Uuid;

pub const CHANNEL: &str = "storefront_cache";
pub const LISTENER_NAME: &str = "storefront-cache-v2";
/// Sent by a storefront process when it starts; not a store id.
pub const START_PAYLOAD: &str = "storefront-start";

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Hard,
    Soft,
    Stock,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Event {
    /// Listening (again): anything before this may have been missed.
    Live,
    /// The connection dropped: changes are missed until `Live`.
    Lost,
    Change(Uuid, Kind),
}

/// `parseStorefrontCachePayload`: None for anything that is not one of ours.
pub fn parse(payload: &str) -> Option<(Uuid, Kind)> {
    let (id, kind) = if let Some(id) = payload.strip_suffix(":soft") {
        (id, Kind::Soft)
    } else if let Some(id) = payload.strip_suffix(":stock") {
        (id, Kind::Stock)
    } else {
        (payload, Kind::Hard)
    };
    // The TS regex wants the hyphenated 36-character form only.
    if id.len() != 36 {
        return None;
    }
    Uuid::parse_str(id).ok().map(|u| (u, kind))
}

/// Runs forever: connect, LISTEN, pass each change to `on`, reconnect after a drop.
pub async fn run(mut cfg: tokio_postgres::Config, on: impl Fn(Event) + Send + 'static) {
    cfg.application_name(LISTENER_NAME);
    // Notice a half-open connection in about a minute, not the OS default of two hours.
    cfg.keepalives(true).keepalives_idle(Duration::from_secs(30));
    let mut retry = Duration::from_secs(1);
    loop {
        match listen_once(&cfg, &on).await {
            Ok(()) => retry = Duration::from_secs(1),
            Err(e) => eprintln!("store-changes: {e}"),
        }
        on(Event::Lost);
        tokio::time::sleep(retry).await;
        retry = (retry * 2).min(Duration::from_secs(30));
    }
}

/// One connection's life. Returns Ok when a live connection ends, Err when it never got live.
async fn listen_once(cfg: &tokio_postgres::Config, on: &impl Fn(Event)) -> Result<(), crate::AnyErr> {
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
                    eprintln!("store-changes: connection error: {e}");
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
        if payload == START_PAYLOAD {
            continue;
        }
        if let Some((id, kind)) = parse(&payload) {
            on(Event::Change(id, kind));
        }
    }
    drop(client);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_payloads_like_ts() {
        let id = "0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b";
        let u = Uuid::parse_str(id).unwrap();
        assert_eq!(parse(id), Some((u, Kind::Hard)));
        assert_eq!(parse(&format!("{id}:soft")), Some((u, Kind::Soft)));
        assert_eq!(parse(&format!("{id}:stock")), Some((u, Kind::Stock)));
        assert_eq!(parse(&id.to_uppercase()), Some((u, Kind::Hard)));
        assert_eq!(parse(START_PAYLOAD), None);
        assert_eq!(parse("0190a8f21c2d7e3f8a4b5c6d7e8f9a0b"), None);
        assert_eq!(parse(&format!("{id}:other")), None);
    }
}
