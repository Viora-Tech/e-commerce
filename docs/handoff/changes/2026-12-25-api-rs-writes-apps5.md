# api-rs: writes, apps group 5 (25 Dec 2026, unswept)

Branch `rust-move`. `apps/api-rs/src/procs/kit_writes_apps5.rs` ports the apps' own discount and
coupon rows.

- Cart drawer: `writeOwnedDiscounts` (`tierDiscountInput` with `tierGoalBelow`,
  `upsellDiscountInput`, `bundleDiscountInput`, `breakDiscountInputs`, `ownedRow`, the owned
  writer). Every input is checked against `DiscountInputSchema`'s fields and refines before
  anything is written; one TS would refuse hands back. `cartUpsell.activateCart` (group 3) no
  longer hands back when the draft writes discounts. `createTest` never wrote discounts.
- Affiliates: `programs.create`, `programs.save` (code values and switch re-synced for the
  program's affiliates), `setProgram`, `add`, `approve` (its outbox row, as TS), `rotateCoupon`,
  `decideCode`; `programs.archive` moves affiliates and re-syncs their codes.
- Loyalty: `tiers.recalc` for points tiers when the member stays, moves down or leaves every tier
  (history row, customer tags).
- New input programs from `tools/zod_input.ts`: `in_aff_program_create`, `in_aff_program_save`,
  `in_aff_add`, `in_aff_set_program`, `in_aff_decide_code`, `in_loyalty_tiers_recalc`.
- Made visible to group 5 (no behaviour change): `kit_writes_apps1::PUBLIC_AFFILIATE`,
  `kit_writes_apps4::js_slice`.
- Unswept: compiles (`cargo check`), not built or swept. Sweep sections `apps5` and `apps3` (two
  `apps3` cases changed from fallback to port). These paths are not in `ported.ts` or
  `api-rs-paths`.

Hands back to TS:

- no default affiliate program yet (TS makes one on first use with the store entry's rules);
- `affiliates.add` while the blocklist has rows (matching needs the settings secret);
- a loyalty tier move up (queues the "tier unlocked" email and may grant a reward code), spend
  tiers, a customer without a member row (random referral code);
- non-ASCII slugs, names and codes; running out of free slugs or codes.

Still on TS in the apps area: affiliate payouts, commissions, `decide`, `blocklist.add`, portal
domain calls; loyalty points redeem, cancel, adjust, import, reset; reviews sends and Judge.me
import; aftercare claims.
