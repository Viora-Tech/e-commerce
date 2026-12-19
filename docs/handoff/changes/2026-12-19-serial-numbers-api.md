# Serial numbers, step 1: database, rules and API

Spec: `docs/design/serial-numbers.md`. No screens yet; the admin and merchant app screens are built
on `serials.*`.

- **Migration 0310** adds `product.track_serials` (off), `serial_unit` (one row per physical item,
  unique per product and serial, ignoring upper and lower case) and `serial_event` (its life).
  Only additive. Deleting an order, a return or a purchase order clears the link, not the unit.
- **Rules** live in `packages/core/src/serials/`: `add` (by hand, import, receipt), `pack`,
  `returned`, `replaced` (the changes), `list`, `lookup`, `pack-check`, `claim-check` (the reads).
  `@commerce/core/serials` is the part safe for the browser (tabs, statuses, cleaning a list).
- **Hooks** run in the transaction of the stock change: receiving, `packFulfillmentOrderLines`
  callers with scans, `unpackFulfillmentOrder` (every cancel and undo), returns, RTOs, replacements.
  The packing update locks the unit row and asks for `status = in_stock`, so one unit has one sale.
- **API**: `routers/serials.ts`, plus optional `serials` on `purchaseOrders.receive`,
  `orders.fulfil`, `orders.fulfilAll`, `orders.createShipment`, `shipments.bulkBook` (`perOrder`),
  `returns.receive` and `returns.restock`, and `trackSerials` on `products.update` and
  `products.save`. A refused scan is a 400 with `data: { code, serial }` and a message to show.

Good to know:

- Serials are always optional. Packing without one works as before, and scans for a product with the
  switch off are ignored.
- Nothing is guessed: if one of two units comes back and nobody scans, no unit moves.
  `serials.getForReturn` answers `mustPick` then.
- Warranty uses the claim rules. With claims off and no rule for the brand or product a unit shows
  no warranty, because the usual length is then only a default.
- Removing a unit (`serials.writeOff`) does not change the stock count.
- `status` decides where a unit is. A restocked unit keeps its last `order_id` until sold again.

Not covered: a transfer between locations does not move the unit's location; sending a lost parcel
again keeps the old serial on the order; automations and "mark as fulfilled" pack without serials;
inbound shipments marked delivered receive without serials (add them later with `serials.add`).
