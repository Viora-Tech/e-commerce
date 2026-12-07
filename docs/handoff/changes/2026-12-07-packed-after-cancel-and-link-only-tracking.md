# Packed after a cancelled booking counts as packed (#2531); link-only tracking left undone

Branch: `dev` (committed directly). No migration.

## What changed

- `packages/core/src/order/aggregate-status.ts` `deriveFulfillmentStatus`: removed the #1469 rule
  "every courier booking cancelled → unfulfilled". Since 8f71cd886 a cancel always unpacks its
  items, so anything still packed was packed again by hand (Ship › Shipped yourself) and now
  counts by packed quantities. Live order #2531 (two cancelled Delhivery bookings, packed again
  by hand) read 1/1 packed but sat in To ship because of that rule.
- Kept the one case that still needs it: a lost parcel sent again ("Reship",
  `shipping/shipment-lost.ts`) stays packed but is back in To ship until a new label is booked.
  The rule now fires only when no booking is live and one of them is a reshipped lost parcel.
- Tests: `aggregate-status.test.ts` (cancelled + packed → fulfilled, cancelled + unpacked →
  unfulfilled, reshipped lost → unfulfilled) and `recompute.test.ts` (two cancelled bookings, then
  packed by hand → fulfilled). The "marked delivered by mistake after a cancelled booking" test
  now expects `fulfilled` after undo: Mark as delivered packs the items, undo takes back only the
  hand-over.

## Side effects to know

- Old orders whose label was cancelled before the unpack fix (still packed, #2424) read
  `fulfilled` (Packed) instead of To ship on their next recompute. "Mark as not shipped" still
  unpacks them.
- An order whose lost parcel was reshipped and then packed by hand with no tracking number stays
  in To ship (the reship rule cannot tell); booking or a tracking number moves it on.

## Not done: a tracking link without a number

`fulfilOrderLines` (`packages/core/src/order/fulfil.ts`) saves a shipment row only when a
tracking number is typed, so a link alone is dropped. Saving it needs `shipment.waybill`
(NOT NULL, unique with `provider`) to allow null, which is a migration, plus checks on every
reader that treats `waybill` as a string (labels, tracking poll, AWB change, emails, WhatsApp).
Held for the owner's decision. `apps/admin/src/components/orders/tracking-fields.tsx` was left
as is, since the payload change alone would still be dropped by the server.
