//! Whether the call under way has sent a request that may change something outside Koomerce: a
//! courier booking, cancel or pickup (`courier_core::changing`), an email or WhatsApp message
//! (`mail::channels`), a payment gateway call that is not a GET (`pay_net`, Razorpay in
//! `kit_writes_money2`), a non-GET request to a merchant's service (`outside`).
//!
//! A caller that may still hand a call back to TS after the procedure ran (MCP `runAction`, whose
//! `v1::Check` rolls back and hands back a refusal or an answer it cannot shape) must not do so
//! once such a request went out: TS's replay would send it a second time (a second parcel, a
//! second email). The database rows are rolled back either way; the outside request cannot be.
//! Reads that only fetch (GET, AI model calls, storage) are not marked: repeating them changes
//! nothing.
use std::cell::Cell;

tokio::task_local! {
    static SENT: Cell<bool>;
}

/// A request that may change something outside is about to leave (call it before `.send()`).
/// Outside [`watch`] it does nothing.
pub fn mark() {
    let _ = SENT.try_with(|c| c.set(true));
}

/// [`mark`] for a request by method: GET, HEAD and OPTIONS only read.
pub fn mark_method(m: &reqwest::Method) {
    if *m != reqwest::Method::GET && *m != reqwest::Method::HEAD && *m != reqwest::Method::OPTIONS {
        mark();
    }
}

/// Inside [`watch`]: whether a request was marked so far (outside: false).
pub fn sent() -> bool {
    SENT.try_with(Cell::get).unwrap_or(false)
}

/// Runs `f`, and says whether it marked a request as sent.
pub async fn watch<F: std::future::Future>(f: F) -> (F::Output, bool) {
    SENT.scope(Cell::new(false), async {
        let out = f.await;
        (out, SENT.with(Cell::get))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn marks_only_inside_watch_and_only_changes() {
        mark(); // outside: nothing to set, no panic
        let ((), sent) = watch(async { mark_method(&reqwest::Method::GET) }).await;
        assert!(!sent);
        let ((), sent) = watch(async { mark_method(&reqwest::Method::HEAD) }).await;
        assert!(!sent);
        let ((), sent) = watch(async { mark_method(&reqwest::Method::POST) }).await;
        assert!(sent);
        let ((), sent) = watch(async { mark() }).await;
        assert!(sent);
        // A nested courier `changing` scope still marks the outer call.
        let (r, sent) = watch(super::super::courier_core::changing(async {
            super::super::courier_core::mark_sent();
            Ok::<u8, super::super::courier_core::CourierErr>(1)
        }))
        .await;
        assert!(sent && matches!(r, Ok(1)));
        // A courier request outside `changing` (a rate quote) is not a change.
        let ((), sent) = watch(async { super::super::courier_core::mark_sent() }).await;
        assert!(!sent);
    }
}
