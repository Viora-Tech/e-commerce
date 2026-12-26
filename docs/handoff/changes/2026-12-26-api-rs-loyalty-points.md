# api-rs: loyalty points, Judge.me preview, AI sweep (26 Dec 2026, unswept)

Branch `rust-move`.

- `apps/api-rs/src/procs/kit_writes_loyalty.rs`: `loyalty.adjust`, `loyalty.members.import`,
  `loyalty.members.resetAll`, `loyalty.redemptions.cancel`, on the store credit ledger in
  `kit_writes_money.rs`. `kit_batch8::points_summary` made `pub(super)` (visibility only).
- `reviews.judgeme.preview` in `kit_writes_apps7.rs` (route in `kit_routes.rs`).
- `apps/api-rs/tools/fake_ai.ts` + sweep sections `ai1` (named only) and `apps7` in
  `tools/parity_writes.ts`. Results on 26 Dec: apps7 20/20, ai1 7/7.
- A missing loyalty member row hands back (TS makes a random referral code), so that case is not
  in the sweep.
