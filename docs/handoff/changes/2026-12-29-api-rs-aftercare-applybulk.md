# api-rs: warranty claims, exchange offer, AI bulk apply, Cart suggestions state (29 Dec)

Branch `rs-c`. New modules `apps/api-rs/src/procs/aftercare_rs.rs` and `apps/api-rs/src/procs/leftovers8.rs`, registered in `procs/mod.rs` after `leftovers5`.

## Ported
- `aftercare.createClaim`: order locked, warranty switch, cover via the `aftercare.getClaimOrder` port (kit_batch15), claim numbered under `return_number:<store>` advisory lock, one line, `return.requested` outbox row.
- `aftercare.createClaims`: same per item in order; `back: 'here'` approves (no `return.approved`) and receives like `returns.receive` with no restock (serial units noted, `order_recompute::recompute`, `return.received`).
- `aftercare.offer`: old hold released (`release_reserved`), offered size held via `kit_writes_money18::route_and_reserve` (stock crossings included), offer saved; "wait" with no day reads `expectedOn` from purchase orders.
- `ai.applyBulk`: stored suggestions parsed + clamped like `ProductCopySchema`/`clampProductCopy`/`parseSuggestedKeywords`; `descriptionFromCopy`, `mergeKeywords`, `newTags`, alt text; written through askai_actions_b `patch_fields`; items marked applied; executed `ai_action` with undo snapshots.
- `cartUpsell.getSuggestions`: switches, AI on/feature switch, Never suggest list, latest run with left-over count, tab counts, `cartUse`.

## Hands back
Any input Zod might refuse (URLs only taken when plainly `http(s)://host/...`), a wanted size that may sell on pre-order or `CannotShipToState`, clamp cuts through an emoji, mock/malformed AI env, plus what reused helpers hand back. All inside the request transaction (rolls back).

## Still on TS (not routed)
- `aftercare.get` (big read: swap choices with routing previews, brand claim, risk, replacement GST).
- `aftercare.sendNewItem` (creates and places a ₹0 draft, markReplacement, serial moves).
- `cartUpsell.estimateSuggestions`, `cartUpsell.pickSuggestions` (credit estimate needs `suggestionShop`, prompt token sizes, model price; worker-rs has a copy in jobs/cart_suggestions/estimate.rs that is not shared with api-rs yet).

## Small edits to existing files
- `kit_writes_orders2.rs`: `note_returned_units` made `pub(super)`.
- `askai_actions_b.rs`: `snapshots`, `patch_fields` made `pub(super)`.

## Checks
`cargo check` clean (no new warnings in these modules); `cargo test --bin api-rs -- aftercare_rs leftovers8`: 8 passed. No DB/parity sweep run.
