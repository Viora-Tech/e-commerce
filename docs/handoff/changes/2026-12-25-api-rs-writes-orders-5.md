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

Left on TS in this area: `orders.saveDraft` and `orders.duplicateOrder` (draft pricing),
`returns.create` (return eligibility and auto-approve), `shipments.recordStatus` (tracking
events applied like a scan), and `orders.fulfilAll`, `orders.addTracking`,
`shipments.updateTracking` (each calls the courier through `trackNow`).

