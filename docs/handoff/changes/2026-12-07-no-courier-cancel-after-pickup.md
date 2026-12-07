# No "Already cancelled on the courier's app" after pickup (7 Dec 2026)

Owner's decision: once the courier has picked the parcel up, "Already cancelled on the courier's
app" is not offered. That choice unpacks the parcel (items back to To ship and in stock, since
8f71cd886), which is wrong for a parcel still moving. Staff use Send back (RTO) / Return instead.

- Server: `markShipmentCancelled` (`packages/core/src/shipping/shipment-cancel.ts`) now uses the
  same `cancelBlock` check as `cancelShipment`: a `picked_up`, `in_transit` or
  `out_for_delivery` parcel is refused with `ShipmentNotCancellable` (`block: 'picked_up'`,
  "The courier has already collected this parcel, so it can no longer be cancelled."), sent to
  the admin as PRECONDITION_FAILED by the existing `courierToRpc`. Already cancelled / delivered /
  RTO refusals keep their messages. `cancelShipment` is unchanged.
- Admin: `cancelChoices` (`apps/admin/src/components/shipments/courier-pickup.ts`) gives only
  "Cancel and bring it back" after pickup. The Shipments row menu hides Cancel for a picked-up
  parcel whose courier has no cancel API (that choice would be disabled, leaving nothing), via
  new `cancelOffered`. The shipment details card already showed Cancel only at the store.
- No new copy. MCP action doc line for `orders.markShipmentCancelled` updated by hand.
- Tests: `pickup-leave.test.ts` (refused for each picked-up status, nothing moves; the existing
  at-the-store case still passes), `courier-pickup.test.ts`.
