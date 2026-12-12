# RapidShyp cancel frees the AWB first (12 Dec 2026)

## Problem

Cancelling booked RapidShyp shipment for order #2576 (Blue Dart AWB 90768486933, pickup
requested) failed with RapidShyp's remark "Unable to Process cancellation at courier end .
Please try again after some time". RapidShyp's panel has no Cancel for an order with an AWB,
only "Deallocate courier". After the owner deallocated there, Cancel in Koomerce worked.

## Change

`RapidshypProvider.cancel(orderId, ref)` now lives in `packages/shipping-rapidshyp/src/cancel.ts`:

1. With an AWB and RapidShyp's order id (`ref.waybill` + `ref.providerRef`, already passed by
   core's `cancelShipment` / `returnShipmentToSender`):
   - Track Order by AWB (`{ awb }`) to read the shipment id (we do not store it);
   - De-allocate Shipment: `POST /rapidshyp/apis/v1/de_allocate_shipment`, body
     `{ orderId, shipmentId }`;
   - then Cancel Order (`{ orderId, storeName }`) as before.
2. De-allocate says "already de-allocated / not assigned / no AWB": cancel goes on.
3. De-allocate (or the lookup) fails for another reason: cancel is still tried once. If it also
   fails, staff see: "RapidShyp could not free AWB X (remark). Deallocate it in the RapidShyp
   panel, then cancel again. RapidShyp's cancel said: ...".
4. No AWB, or no order id (booking's own clean-up, `cancelPushedOrder`, an old shipment with no
   `providerRef`): Cancel Order only, unchanged.

Request shape source: RapidShyp docs page "Forward B2C > Shipments > POST De-allocate Shipment"
(docs.rapidshyp.com), read 12 Dec 2026. It takes the shipment id, not the AWB. Success sample
`{ "status": true, "remarks": "Shipment successfully de-allocated." }`; no error sample is
documented, so the "already free" wording is matched loosely (`ALREADY_FREE` in `cancel.ts`).

No interface change: `ShippingProvider.cancel(waybill, ref?: CancelRef)` already carried both
values; only its doc comment was updated.

## Not verified live

No calls were made to RapidShyp. The first real cancel of a booked RapidShyp shipment after
release is the live check; if RapidShyp's "already de-allocated" remark reads differently, add it
to `ALREADY_FREE` (the flow still works, it just tries cancel after a failed deallocate).

## Tests

`packages/shipping-rapidshyp/test/rapidshyp.test.ts` - "RapidshypProvider cancel": deallocate then
cancel with exact bodies, "already" still cancels, both failing gives the combined message, lookup
failure still cancels, no AWB / no order id cancels only. Booking-refused clean-up and
`cancelPushedOrder` tests unchanged and passing.
