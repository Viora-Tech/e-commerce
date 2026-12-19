# "Send back" on a failed delivery really sends the parcel back (19 Dec 2026)

Orders › Shipments › failed deliveries: "Send back" on a Delhivery parcel sent `RE-ATTEMPT`, so
Delhivery tried again instead of returning it (live since the list was built).

- `actOnNdr`: for a courier with `rto_after_pickup` (Delhivery) `rto` now goes through
  `sendBackStoreShipment`, the same as Return to sender on the order page: the Cancel Order API,
  shipment to Returned (RTO), RTO task, order note. Couriers that take a return in their own
  failed-delivery call (RapidShyp, Ekart, Shadowfax) are unchanged.
- `DelhiveryProvider.ndrAction('rto')` refuses instead of sending a reattempt.
- `returnShipmentToSender` marks a pending failed delivery `action_taken`, so it leaves the list.

No migration. Not tried against the real Delhivery API.
