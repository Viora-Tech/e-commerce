# api-rs writes, orders area round 5 (unswept)

New file `src/procs/kit_writes_orders5.rs`; parity section `orders6`. Written and `cargo check`ed
only: the coordinator's single build and sweep checks it.

- `orders.deleteDraft`, `orders.deleteDrafts`: held stock (`draft_reserved`) released through a
  bundle's components, then notifications, notes, lines and the order go. Hands back when any
  payment row exists (TS deletes payment attempts, or refuses with a bare 500 on the bulk path).
- `orders.restore`: refusals as TS (not cancelled, refunded, store credit returned); cancelled
  parcels reopen and their unpacked units are committed again (bundles onto components).
- `orders.markReplacement`, `orders.updateReplacement`, `orders.removeReplacement`: saved and
  exchange links, the chain check and notes. Hands back when the old order has serial units
  (units marked replaced), when the new order spent store credit (carried-over profit), on an
  upper-case id (TS compares strings) and where the hand-made program's refines would refuse.
- `orders.updateContact`: email, phone and the customer's name. Hands back with an address,
  billing, `alsoUpdateCustomer` or `moveToEmailOwner`.
- `returns.savePolicy`: the sent fields over the saved policy, parsed with `ret2_policy`.

Part 2 (same round, unswept): `kit_writes_orders6.rs` to `kit_writes_orders8.rs`, parity sections
`orders7`, `orders8`, `orders9`.

- `shipments.recordStatus` (orders6): the event added to the India Post parcel's timeline and applied
  like a scan (recount, out-for-delivery / delivered outbox rows, an open NDR resolved). A courier
  that is not a connected India Post answers 412 as TS. Hands back: the parcel turning RTO, a scan
  that raises an NDR, event times not in `toISOString` form, a tariff card or unusual COD fee.
- `returns.create` (orders6): the merchant's return, eligibility as `returnEligibility` (only
  cancelled and nothing left refuse), lines, `return.requested` outbox row. Never auto-approved
  for the merchant, as TS.
- `orders.fulfilAll`, `orders.addTracking`, `shipments.updateTracking` (orders7): the manual pack
  and tracking paths. Hands back where TS would call the courier (`trackNow` on a connected app,
  a typed courier that is a connected app), tracking links in the number box, scanned serials,
  orders without parcels yet, deposit balance due, several held parcels.
- `orders.saveDraft`, `orders.duplicateOrder` (orders8): plain domestic drafts with catalogue or
  typed prices, GST rate/HSN, addresses, notes, expired holds released. Hands back: discount codes,
  a picked shipping rate, custom items, addresses abroad, billing GSTIN, store credit, a hold still
  running.

Shared helpers: `kit_writes_orders4::{not_imported, family, sellable, write_crossings}` and
`kit_writes_orders5::release_reserved` are `pub(super)`.

