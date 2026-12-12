# Bulk booking keeps the abroad courier pick and its charge

Branch: committed straight to `dev`. No migration.

**Bug.** Bulk Create shipment from the Shipments workspace booked an abroad order (ShipGlobal,
"Calculated by courier" rate) without the checkout pick saved at `order.shipping.courier`. The
bulk loop sent no `serviceId` and no `quotedChargePaise`; core's `withCourierPick` still filled
the service when the order booked on the pick's app, but the quote never reached
`bookedCourier`, and ShipGlobal answers a booking with no charge of its own, so the shipment's
courier charge stayed empty (profit had no courier cost). The single-order Create shipment
sends both from its "Chosen at checkout" row.

**Fix.**
- `courierPickBooking(shipping, providerId, own)` in
  `packages/api/src/services/shipment-choices.ts`: the pick's service id, label, carrier and
  `courierCostPaise` as the quoted charge, only when booking with the pick's courier app. An
  Edit popup quote for the order wins. Null for any other courier and for orders without a
  pick (all Indian orders), so they book as before.
- `bookOrders` in `packages/api/src/services/shipments-workspace.service.ts` spreads it into
  `createShipmentForOrder` (not when the merchant overrode the courier), and the single-courier
  fast path (`bulkCreateShipments`) is skipped when any order in the batch has a pick.

**Tests.** `packages/api/test/bulk-book-courier-pick.test.ts` (database, a courier that, like
ShipGlobal, returns no charge) and `courierPickBooking` cases in
`packages/api/test/bulk-ship-per-order.test.ts`.

**Note.** The quote kept is the checkout one (the weight priced at checkout); if the packed
weight differs a lot, the charge can be corrected in Profit, as with any quoted charge.
