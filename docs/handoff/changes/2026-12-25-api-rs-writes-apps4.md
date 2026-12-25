# api-rs: writes, apps group 4 (25 Dec 2026, unswept)

Branch `rust-move`. `apps/api-rs/src/procs/kit_writes_apps4.rs` ports the Quantity breaks deal
writes: `quantityBreaks.save`, `setLive`, `duplicate`, `startTest` and `endTest`. Each deal
writes its own automatic product discount, like core's `saveDeal`, and going live onto another
live deal's products is refused with CONFLICT, like `findDealConflict`.

- Input programs `zod/in_qb_save` and `in_qb_start_test` are `DealInputSchema` /
  `StartTestSchema` without their refines, made from a scratch module; Rust checks the refines
  after the parse and hands back on a refusal. `in_qb_set_live` and `in_qb_end_test` come from
  `tools/zod_input.ts`.
- Unswept: the code compiles (`cargo check`), but it has not been built or swept. Sweep section
  `apps4` in `tools/parity_writes.ts`. These paths are not in `ported.ts` or `api-rs-paths`.

Still on TS in the apps area, and why:

- affiliates `programs.create` / `save`, `setProgram`, `add`, `approve`, `decideCode`,
  `rotateCoupon`: they make or re-sync coupons.
- `blocklist.add`: uses the settings secret.
- payouts, commissions and `decide`: money.
- portal domain: outside calls.
- `loyalty.tiers.recalc`: unlocking a tier can issue reward codes, and it retags customers.
- `redeemFor` / `cancel` / `adjust` / imports: points and codes.
- `reviews.ask*`: sends.
- `pastOrdersPreview`: belongs to the ask flow.
- `judgeme` import: outside service.
- every aftercare claim step: orders, couriers and sends.
