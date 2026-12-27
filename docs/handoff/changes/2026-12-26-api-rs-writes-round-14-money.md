# api-rs writes, round 14: money 2 (unswept)

Branch rust-move. `cargo check --tests` passes; not built or swept yet.

## What moved to Rust

- New `apps/api-rs/src/procs/kit_writes_money2.rs`:
  - `applyPaymentStatus` for a payment named by id. It follows storefront-rs `webhooks_pay/apply.rs`: forward-only status, refund-needed rules, settle the balance once, capture held store credit, recompute. A payment that would convert a checkout draft hands back.
  - `recordBalancePaid` (with `openBalanceAttempt` and `createPaymentAttempt`).
  - `orders.collectPayment`, including "Store credit" through `pay_order_with_store_credit`.
  - `orders.markImportedPaid`.
  - `orders.setStatus`, but only with `paid`. Fulfilled, delivered and cancelled still hand back.
  - The Razorpay admin client: provider resolution like `providerForPayment`, `refundOnce`, and `capture`. It reads `RAZORPAY_BASE_URL`; when that is unset it uses Razorpay's own host.
  - `carriedOver` and `setDraftStoreCredit`.
- `orders.refund`: a gateway refund through `razorpay` or `razorpay_upi` now runs in Rust. Other gateways hand back.
- `orders.capture`: Razorpay captures now run in Rust. A checkout draft hands back *before* Razorpay is called.
- Other helpers' files changed, as the coordinator approved for item 2:
  - `kit_writes_orders5.rs`: deleting a draft removes payments that never took money; carried-over money uses `carried_over`.
  - `order_recompute.rs`: carried-over money uses `carried_over`.
  - `kit_writes_orders8.rs`: drafts accept `storeCreditPaise`.

## TS change (tests only, default unchanged)

Each gateway adapter can be pointed at a local fake with an environment variable:

- `RAZORPAY_BASE_URL`: sets the axios base URL of the razorpay SDK, in `packages/payments-razorpay/src/razorpay.ts`.
- `CASHFREE_BASE_URL`, `SNAPMINT_BASE_URL`, `VELOCITY_BASE_URL`, `DECENTRO_BASE_URL`: each in that adapter's request helper.

When a variable is unset, the adapter uses its real host as before.

## Tests

- `tools/razorpay_fake.ts` adds one fake per side. It accepts only made-up keys.
- The new harness section is `PW_ONLY=money14`. After every case it compares the store credit balances on both sides, and the requests each side sent to its fake.
- money13 fixture fix: the second and later captured rows on one order are now `multi_capture`. This fixes the `payment_one_capture_per_order` crash in the combined sweep.

## Safety notes

- A Razorpay refund is idempotent by refund key (`rf_<payment>_<already>`). If Rust falls back after a refund, the TS replay finds the same refund and does not refund again.
- A capture is not idempotent. Every hand-back that could follow a capture is checked before the call.
