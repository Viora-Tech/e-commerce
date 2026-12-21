# ShipGlobal: a saved order is finished, never booked twice; customs gets the invoice's goods value

On the live shop a ShipGlobal booking stopped with "no tracking number came back" and an empty wallet.
ShipGlobal saves an order (`order/add`) before it takes the money (`getLabel`). We rolled everything
back in between, so a second click would have added a second order.

## Booking

- **Tracking number**: `packages/shipping-shipglobal/src/tracking-number.ts` looks in the known keys,
  then nested, then for any SG number. It never takes our own reference, a phone or a plain id. When there
  is none, the message and the log name the fields that came back, with no values.
- **Memory**: `courier_saved_order` (migration `0317`) holds a saved order that was not paid. It is written
  with `commitBeside` (`packages/db/src/with-store.ts`), on its own connection, so it survives the
  booking's rollback and a second click waiting on the order's lock sees it. It has no foreign key to
  `order` on purpose: that would wait on the same lock. Every way to book goes through
  `bookWithMemory` (`packages/core/src/shipping/saved-order.ts`).
- **Next click** (`packages/shipping-shipglobal/src/booking.ts`): same details, pay for that order; changed
  details, cancel it there first and add a new one only if that worked; paid there already, save the
  number; no answer, check tracking and never pay by itself.
- **Order cancelled here**: the worker's order push job cancels the saved order at ShipGlobal and writes
  a note on the order. One already paid there is left alone and noted.
- **Words**: `shipglobalBookingContent` in `apps/admin/src/data/shipglobal.ts`, with Hindi. The API's own
  sentences (bulk ship, AI, phone app) are English, like every courier's.

## Customs value and the invoice of an order paid in another currency (owner, 21 Dec 2026)

- One rule, `packages/core/src/order/goods-value.ts`, used by the GST invoice and the customs value.
  Products keep their own rupee price; delivery takes the whole difference to the rupees received
  (#2575: 11,499.00 + 2,946.41 = 14,445.41). With free delivery, or too little of it, the products share
  the difference. The gateway fee is never taken off. Rupee invoices did not change.
- The same split is used while the gateway has not said the rupees yet, so the product's price, and what
  customs is told, does not change when the figure arrives.
- `customsValues` (`packages/core/src/shipping/customs-value.ts`) gives ShipGlobal, DHL Express and FedEx the
  goods lines of the parcel's issued invoice, or what that invoice will say. A total that does not divide
  by the quantity becomes two lines a paisa apart. A free replacement keeps the order's price.
- Insurance, COD, weight and Profit still use what they did (`valuePaise`).
- Issued invoices are not touched. One issued before this and rebuilt before its month is filed
  (GSTIN or export details saved, "Recalculate GST from products") takes the new split, same number and
  total. After filing it is locked: credit note only.

## Migration

`0317_courier_saved_order`: a new table, a lookup function and row security. Additive, safe to run before
the new code. Check its `when` is still the highest at merge.

## Not known until a real booking

- What ShipGlobal's `order/add` really answers, and its exact words for an empty wallet.
- ShipGlobal says the invoice number and order reference must be unique. It may refuse a new order after a
  cancel, or the second parcel of a split order. We then explain it and add nothing.
- Whether tracking answers for an order that is saved but not paid.
