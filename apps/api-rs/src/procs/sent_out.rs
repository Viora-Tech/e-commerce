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

/// What a caller says when a procedure sent a request outside and then could not finish in
/// api-rs (its rows were rolled back, and it is not handed to TS, which would send it again).
pub const UNFINISHED: &str = "It was sent, but could not be finished here. Check it in the admin before trying again.";

/// The outcome of a call that may have sent a request outside: a hand-back (`Out::Fallback`)
/// after a send becomes a plain 500 `INTERNAL_SERVER_ERROR` in oRPC's error shape with
/// [`UNFINISHED`] (no `x-api-rs: fallback`, so admin-spa and the v1/MCP proxy show it as a failure
/// and never replay it), counted in `gaps` and logged. Anything else, and every hand-back before a
/// send, is left exactly as it was.
pub fn settle(path: &str, out: crate::rpc::Out, sent: bool) -> crate::rpc::Out {
    use crate::rpc::{Out, RpcError};
    match out {
        Out::Fallback(why) if sent => {
            eprintln!("[api-rs] {path}: sent outside, then {why}; answered 500, not handed back");
            crate::gaps::record(path, &format!("sent outside, then: {why} (answered 500, not replayed)"));
            Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, UNFINISHED))
        }
        other => other,
    }
}

/// Runs a procedure call under [`watch`] and [`settle`]s it: what `/api/rpc` (main.rs `run`) and
/// `/api/v1` use.
pub async fn run_settled<F: std::future::Future<Output = crate::rpc::Out>>(path: &str, f: F) -> crate::rpc::Out {
    let (out, sent) = watch(f).await;
    settle(path, out, sent)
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

    fn status_and_header(o: crate::rpc::Out) -> (u16, Option<String>) {
        let r = crate::rpc::into_response(o);
        (r.status().as_u16(), r.headers().get("x-api-rs").and_then(|v| v.to_str().ok()).map(str::to_string))
    }

    #[tokio::test]
    async fn a_hand_back_after_a_send_is_a_500_never_replayed() {
        use crate::rpc::Out;
        // A procedure that booked/sent, then could not finish: not a hand-back.
        let out = run_settled("orders.createShipment", async {
            mark_method(&reqwest::Method::POST);
            Out::Fallback("booking answer api-rs cannot read".into())
        })
        .await;
        match &out {
            Out::Err(e) => assert_eq!((e.code, e.status, e.message.as_str()), ("INTERNAL_SERVER_ERROR", 500, UNFINISHED)),
            _ => panic!("expected the 500"),
        }
        let (status, header) = status_and_header(out);
        assert_eq!(status, 500);
        assert_ne!(header.as_deref(), Some("fallback"), "a fallback header would make admin-spa replay it");
        // The same inside a courier `changing` scope.
        let out = run_settled("shipments.schedulePickup", async {
            let _ = super::super::courier_core::changing(async {
                super::super::courier_core::mark_sent();
                Ok::<(), super::super::courier_core::CourierErr>(())
            })
            .await;
            Out::Fallback("later step".into())
        })
        .await;
        assert_eq!(status_and_header(out).0, 500);
    }

    #[tokio::test]
    async fn a_hand_back_before_any_send_is_unchanged() {
        use crate::rpc::Out;
        let out = run_settled("orders.createShipment", async { Out::Fallback("not ported".into()) }).await;
        assert!(matches!(&out, Out::Fallback(r) if r == "not ported"));
        assert_eq!(status_and_header(out), (501, Some("fallback".into())));
        // A GET to an outside service (a read) does not count as a send.
        let out = run_settled("shipments.label", async {
            mark_method(&reqwest::Method::GET);
            Out::Fallback("label drawn in TS".into())
        })
        .await;
        assert_eq!(status_and_header(out), (501, Some("fallback".into())));
        // Answers and refusals pass through whether or not something was sent.
        let out = run_settled("orders.addNote", async {
            mark();
            Out::Err(crate::rpc::RpcError::new("BAD_REQUEST", 400, "no"))
        })
        .await;
        assert_eq!(status_and_header(out).0, 400);
    }
}
