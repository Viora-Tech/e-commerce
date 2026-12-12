# RapidShyp: Print label after a deallocate + rebook (12 Dec 2026)

## Bug

Order #2576: its RapidShyp shipment (Blue Dart AWB 90768486933, RapidShyp order `2576`) was
deallocated and cancelled, then booked again from Koomerce (AWB 90768512612, RapidShyp order
`2576-2`). Print label failed with "Could not get the label — RapidShyp gave no label for AWB
... yet." while RapidShyp's panel showed the label for the new order.

## Cause

`getLabel` finds the shipment id with Track Order by AWB. The matcher took the **first** shipment
detail whose AWB matched **or was empty**. A deallocated shipment has an empty AWB, so when Track
Order listed it before the new one, the label was asked for the dead shipment and Label PDF gave
no link. Cancel's own lookup (`cancel.ts`, for De-allocate) had the same weak fallback.

Also, the admin message swapped the waybill for the order number, so "for AWB 9076..." read
"for AWB #2576".

## Fix

- `track.ts` `shipmentForAwb(details, awb)`: an exact AWB match always wins (a live one before a
  cancelled/deallocated one). An empty-AWB detail is used only when it is the single live one.
  Used by `getLabel`, Create pickup's lookup and cancel's De-allocate lookup.
- `getLabel(waybill, ref?)` now takes the stored shipment's `providerRef` (shared `getLabel`
  signature in `packages/shipping/src/types.ts` gained an optional `CancelRef`; other couriers
  ignore it). No label by AWB: Track Order by `orderId` (the same call booking already uses),
  then Label PDF for that shipment.
- When both fail: "RapidShyp gave no label for AWB X yet. Download it from the RapidShyp panel
  (order 2576-2) for now." (or "did not find a shipment ..." with the same hint).
- `shipping.service.ts` `staffLabelMessage`: "for #2576 (AWB 90768512612)" instead of
  "for AWB #2576". Print label and label sheets pass `providerRef`.

## Booking label link

Checked `finish.ts`/`booking.ts`: a label link returned at booking is already stored (wrapper
`labelURL`, else one `generate_label` right after the AWB). Only `https://` links are kept. For a
picked courier (create_order + assign_awb) RapidShyp sends no link in the answer, and the
`generate_label` right after can come back empty while RapidShyp is still making the label, so
those shipments rely on `getLabel` at print time. Nothing was being dropped.

## Tests

`packages/shipping-rapidshyp/test/label-after-rebook.test.ts` (mocked fetch): old empty-AWB
shipment listed first → new one picked; only the old one by AWB → label by order id; nothing →
panel hint. Package suite 118/118; typecheck shipping-rapidshyp, shipping, api clean; Biome clean.

## After release

Print label on #2576 should work. If not, the message now names RapidShyp order `2576-2`.
