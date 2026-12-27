# api-rs: wave "upsell" — Cart drawer and aftercare calls (26 Dec 2026, unswept)

Branch `rust-move`. Written in one go, `cargo check`ed once, not built, unit-tested or swept.

- `apps/api-rs/src/procs/kit_writes_upsell1.rs`: `cartUpsell.state`, `stickyCart`, `themeLook`,
  `drawerColours`, `carts`, `discounts`, `discount`, `analyticsCsv`, `analyticsTopProducts` (reads TS
  logs as changes: Rust writes the same `store_activity` row), `publish` and `saveDiscount`
  (sensitive: step-up and approval gates as every routed write), `unpublish`, `startTest`,
  `stopSuggestions`, `approveSuggestion`, `approveAllSuggestions`, `saveSuggestion`; plain reads
  `previewLink`, `previewProducts`.
- `apps/api-rs/src/procs/kit_writes_aftercare1.rs`: `aftercare.sendBrandClaim`, `answerBrandClaim`,
  `askBrandAgain`, `settleFee`, `saveTest`, `repair`, `sendItemBack`, `holdLonger`, `answerOffer`;
  read `listBrandClaims`.
- Small helpers made `pub(super)` in `kit_writes_apps1.rs`, `kit_writes_apps3.rs`, `kit_writes_g.rs`;
  `kit_batch12.rs` gains `cart_upsell_csv` and `cart_upsell_cart_stats`.
- Routes: `kit_routes_writes.rs` (writes and logged reads), `kit_routes.rs` (plain reads).
- Zod input programs: `in_cu_state`, `in_cu_publish`, `in_cu_preview_link`, `in_cu_preview_products`,
  `in_cu_save_suggestion`, `in_cu_save_discount` (the builder form without its superRefine; Rust
  checks it), `in_ac_*` (`in_ac_answer_brand_claim` without its refine; Rust checks it).
- Sweep sections `upsell1`, `upsell2`, `aftercare1` in `tools/parity_writes.ts`.

Still on TS (see plan.md "Wave upsell"): `cartUpsell.getSuggestions`, `estimateSuggestions`,
`pickSuggestions`; `aftercare.get`, `createClaim`, `createClaims`, `offer`, `sendNewItem`.
