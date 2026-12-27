# api-rs writes, round 13: money (unswept)

Branch `rust-move`. New file `apps/api-rs/src/procs/kit_writes_money.rs`, routes in
`kit_routes_writes.rs`, `mod kit_writes_money` in `procs/mod.rs`, zod programs `in_sc_*`, `in_gc_*`,
`in_orders_refund`, `in_orders_capture`, `in_customers_merge`, `in_privacy_anonymise`
(`in_sc_adjust` and `in_gc_adjust`: the `!== 0` refine is checked in Rust, 0 hands back).

Ported: store credit adjust and gift-card move, gift cards (issue with a code, update, disable,
adjust, gift card product, settings), refunds that never reach a gateway, capture refusals,
customer merge, customer erasure. Nothing calls a gateway, storage or a sender: those paths hand
back to TS. Details and the hand-back list: `apps/api-rs/docs/plan.md`, "Writes, round 13".

Not run yet: `cargo build` and the sweep (`PW_ONLY=money13`). `cargo check` passes and
`scripts/check-rust-api.ts` shows nothing new over the baseline.

To check after the sweep: the expiry day maths (`credit_expiry_at`, SQL copy of
`startOfDay(dayStart(day))`), the spent-credit return order, the merge's consent and note text.
