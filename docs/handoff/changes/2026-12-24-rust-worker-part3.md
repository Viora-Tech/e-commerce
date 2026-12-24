# Rust worker, part 3 (branch rust-move, 24-25 Dec)

More worker jobs ported into `apps/worker-rs`, each checked against TS on the local DB with
`apps/worker-rs/tools/parity/run.py`. Nothing runs in Rust on the live shop: a job moves only when
its name is in `RUST_WORKER_JOBS` on both workers, and deploy does not set it.

## Ported
- **cart-suggestions** sweep (AI picks per product, the mock/off/unlimited AI modes). The cart buy
  rule with pre-order campaigns moved into a shared crate `crates/commerce-rules`, used by
  storefront-rs and worker-rs. Text rules (`cart_suggestions/text.rs`) pass the TS test vectors.
- **back-in-stock** restock job body (`jobs/back_in_stock.rs`, `worker-rs restock <store> <variant>`):
  settings check, free quota, batches with the pause, stop when stock runs out, custom domain links.
- **outbox relay** (`jobs/outbox_relay/`, `worker-rs once outbox-relay`): every outbox event routed
  to the same queues with the same job ids and options; `routes.json` is generated from the TS
  constants (`tools/outbox/consts.ts`) and checked by the `outbox-routes` case.
- **rollouts-tick**: start, end and fail rollouts (theme publish + versions, checkout branding,
  discount and catalog changes).
- **Order messages** with their own data: return / exchange / claim messages, refund issued,
  shipping update (with the old waybill), COD confirm link (WhatsApp first, else email).

## Parity
Full run on 25 Dec: 76 cases, all same (sweeps, 14 deliveries, 26 order messages, 5 restocks, the
cart-suggestions cases, outbox relay + routes, rollouts-tick). The `indexnow` case once showed a
difference from a cursor left in Redis by an earlier case; its setup now clears every fixture
store's IndexNow keys, and it is same again.

## TS bug found
#1910: the back-in-stock brand loader uses the transaction after it has committed, so restock
emails hang. Not fixed in TS; the harness compares against the intended behaviour.

## Still TS / left
- Per-store fairness and the queue-level move, so the notifications and back-in-stock consumers
  can run in Rust: design note in `apps/worker-rs/docs/plan.md` (about a day, then the move).
- Order messages still refused: balance asks, draft invoice, transfer requested, unpaid-cancel
  notice (half a day); Affiliates / GST invoices email extras (a day or more).
- Outbox relay for the platform sales store (billing side effects; half a day to a day).
- automations-tick, loyalty-points, class C polls: see plan.md.
