# RapidShyp: a picked courier is put on the order an earlier booking left there

Before: booking a picked courier (e.g. EKart Surface 2 Kg) for an order RapidShyp already held
under our number (order 2526) stopped with "Order 2526 is already on RapidShyp from an earlier
booking. Open order 2526 in RapidShyp ... and assign ... there, then add its AWB here with
Ship › Shipped yourself." (see 2026-11-14-rapidshyp-already-there.md).

Now, when `create_order` answers "already exists" on the picked-courier path, `bookExisting`
(`packages/shipping-rapidshyp/src/booking.ts`) finds that order by our order number, using only
endpoints the package already calls:

1. Track Order by order id (`findShipmentId`, now returning the shipment's AWB, courier name and
   whether it is cancelled; `foundShipment` in `src/track.ts`).
2. No shipment there yet (Track Order answers "not found" until an AWB exists): Approve Order,
   which gives the shipment id (RapidShyp support, 16 Nov).
3. Update Order with this parcel's package, then `assign_awb` with the picked courier, then pickup
   and label as for any booking. The order shows as booked with the AWB.

Other cases:
- Already on an AWB: that AWB is returned with the courier Track Order names, and nothing is
  booked or scheduled again (Create pickup asks for the pickup if needed). Track Order's B2C
  sample does not document a courier field; `courier_name` / `courierName` are read when sent.
  With none, staff see "Order 2526 is already booked on RapidShyp ... on AWB X, but RapidShyp did
  not say which courier ... add AWB X here with Ship › Shipped yourself."
- Cancelled on RapidShyp (Track Order status CAN/CANCELLED, or "cancel" in the approve/assign
  refusal): "Order 2526 is on RapidShyp from an earlier booking but cancelled there, so it cannot
  be booked again under 2526, and we did not make a second copy. Book it in RapidShyp, then add
  its AWB here with Ship › Shipped yourself." Never `2526-2`.
- Order not found, or the courier refused: the old message (open it in RapidShyp and assign the
  courier there), with what each call said in the error's reason. Nothing is cancelled.

Not verified against live RapidShyp: whether Approve Order answers a shipment id for an order
approved earlier, and whether Track Order names the courier. Tests:
`packages/shipping-rapidshyp/test/rapidshyp.test.ts` ("a picked courier for an order an earlier
booking left on RapidShyp").
