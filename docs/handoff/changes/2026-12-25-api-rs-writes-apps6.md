# api-rs: writes, apps group 6 (25 Dec 2026, unswept)

Branch `rust-move`. `apps/api-rs/src/procs/kit_writes_apps6.rs` ports the affiliate money writes
and the blocklist; `kit_writes_apps5.rs` gains the loyalty tier move up and the blocklist match.

- Affiliates: `payouts.create`, `payouts.markPaid` (outbox `affiliate.payout_paid`),
  `payouts.cancel`, `commissions.decide`, `commissions.approveDue` (outbox
  `affiliate.commission_approved` / `affiliate.commission_reversed`). Same rows, same sums and
  rounding as `payouts.ts`, `commissions.ts`, `gst.ts`, `tds.ts`, `hold.ts`. No money moves: these
  are ledger rows only.
- `affiliates.blocklist.add`: `blocklistKey`, `blocklistHint`, `fraudIndex` (HMAC-SHA256 under
  `SETTINGS_SECRET`) and the `v2` encrypted value (`crypto.rs`). Without the secret it hands back.
- `affiliates.add` (group 5) now refuses a blocked email or domain like TS instead of handing back.
- `loyalty.tiers.recalc` moves up: the "tier unlocked" `loyalty_notification` row (`queueLoyaltyEmail`;
  TS writes no queue job there, the email worker reads the table).
- New input programs: `in_aff_commission_decide`, `in_aff_payouts_create`,
  `in_aff_payout_mark_paid`, `in_aff_blocklist_add`.
- Unswept: compiles (`cargo check`), not built or swept. Sweep section `apps6` (keys `au`, it
  compares the commission and payout rows, so balances, before and after through the full-DB
  diff). The `apps5` move-up case now expects a port. Not in `ported.ts` or `api-rs-paths`.

Hands back to TS:

- a due commission whose order came back (TS asks returns whether it was swapped);
- two due commissions with the same hold end (TS reads them in no fixed order; TDS depends on it);
- a first move up onto a tier with a free reward (the reward code is random);
- non-ASCII blocklist values (JS case mapping).

Not started in this round: loyalty points redeem, cancel, adjust, import, reset (they need
`changeStoreCredit` and the store-credit ledger written in Rust first), every AI call (needs a
client that sends what the Vercel AI SDK sends, structured output and streaming), Judge.me import,
the affiliate portal domain and the aftercare claim steps.
