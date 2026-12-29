# api-rs: aftercare.get, aftercare.sendNewItem, shipments.quote with a saved route (29 Dec)

Branch `rs-e` (from origin/dev). Rust only, nothing in TS changed.

## Ported

- `aftercare.get` (new `procs/aftercare_rs2.rs`): the whole exchange / claim page read. The swap
  lines and choices, the expected date, `canSendNow` (a new routing preview without locks:
  `kit_writes_money18::preview_routed`), cover from kit_batch15's `warrantyState`, other claims with
  the same serial, the brand claim and its profit orders, the item's cost, the shop's brands, the
  claim guard (blocked + 12-month counts), replacement GST (`kit_writes_money19::replacement_gst_pair`,
  which now also takes "no new order yet").
- `aftercare.sendNewItem` (same file): lock, `assertMaySend`, hold released, ₹0 staff draft made
  (`create_draft`), marked paid (`checkout_paid_at`, `is_test` copied), saved on the return, placed as
  core `convertDraft` places it (`place_draft_as`, no `order.placed`, `return.exchanged` queued),
  linked with `mark_replacement_core` (a refusal sets `carried_over_paise` 0), the return's serial
  units marked replaced (+ `linkReplacementUnits`), return resolved when its item is back.
  Out of stock reads "The new item is sold out, so it cannot be sent." (`Caller::SendNewItem` in
  kit_writes_money22).
- `shipments.quote` with a Delivery options route saved at checkout (`ship_quotes_rate.rs`):
  `bookingContext` (the parcel's own route, the option, the rules the items win) and `bookingPlan`
  (`rowRoute`, the rule pool, forced routes, `savedRouteRow`, the fallback by strategy) now mark
  "Chosen at checkout" and fill `checkout`. The hand-back for this case is gone.

## Small changes to shared code

- `kit_writes_orders5::mark`: serial units on the old order hand back only when there is no link
  already (TS calls `markUnitsReplaced` only then). `link_before` and `mark_replacement_core` are
  `pub(super)`.
- `kit_writes_orders2::identify` / `Unit` are `pub(super)`.
- `kit_writes_money22`: `place_draft_as(.., Caller)`; `place_draft_core` is unchanged for callers.

## Still hands back

`drafts.write` missing or held for approval; a return without lines; an address the draft port
refuses (abroad, PIN/state refine, no phone); a brand credit out of the schema's range; an unknown
`sendWhen`; a non-ASCII claim serial; no warehouse ships to the state (`CannotShipToState`); a
`fulfillmentOrderId` that is not a uuid or a delivery config the engine types do not read; and
whatever the reused ports hand back. Write-side hand-backs roll back with the transaction.

## Checks

`cargo check --tests` clean (only warnings from before). `cargo test` for aftercare, ship_quotes_rate,
orders5 and money22: see the report. No DB tests were added (no test DB here); unit tests cover
`assertMaySend`, the booking plan and the parcel route merge.
