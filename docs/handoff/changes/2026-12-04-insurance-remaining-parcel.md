# Insurance on the part of an imported order still to ship

Committed straight to `dev`, not pushed. Fixes #1838. No migration.

## The bug

An imported order (Shopify) whose first item had already shipped before the import: a ₹11,999
glass pad fulfilled on Shopify, a ₹8,499 mouse left, order total ₹19,700. Create shipment for the
mouse priced Delhivery Protect on the whole order: 0.40% × ₹19,700 = ₹78.80 instead of
0.40% × ₹8,499 = ₹34.00.

Live read (read-only): the order has no `fulfillment_order` rows and no `shipment` rows. The pad's
"Fulfilled #2117-F1" is only `order_line.fulfilled_quantity = 1` (the name is Shopify's
fulfilment name). Parcels are made lazily (`ensureFulfillmentOrders`), and the Create shipment
draft and quote did not make them.

## Root cause

Two places treated "no parcel yet" as "the whole order ships", even when some units had already
left:

- `packages/api/src/services/create-shipment.service.ts`, the "order older than parcels" branch
  of the draft: the parcel's value was always `o.totalPaise`, though it lists only the unpacked
  units.
- `packages/core/src/shipping/delivery-options/insurance.ts`, `quoteDeclaredValuePaise`: with no
  `fulfillmentOrderId` it returned the order total, ignoring the value the drawer asked with.

## Fix

- The draft's value is the order total only when nothing of the order has shipped; otherwise the
  remaining lines' value (as #2073 already does for a parcel with shipped units).
- `quoteDeclaredValuePaise` with no parcel: a value below the order total (`isPartOfParcel`) is
  the part still to ship, so it prices on that; otherwise the order total as before.
- Booking was already right in the one-location case: `ensureFulfillmentOrders` makes one parcel
  with the pad packed, `separateShippedUnits` moves the mouse to its own parcel, and
  `declaredValuePaise` falls back to its lines (₹8,499). The test now proves it.

#2117's mouse now shows Insurance ₹34.00 (0.40% × ₹8,499, before GST) and books with
`total_amount` / `commodity_value` ₹8,499. The value is the line price, not a share of the ₹798
discount, the same rule as #2073.

## Tests

`packages/api/test/shipment-details.test.ts`, "Create shipment: the value insured when part of
the order already shipped": draft value, quote cover value and booked `declared_value_paise` are
₹8,499; with nothing shipped they stay at the order total.

## Left open

If the shipped and unshipped lines sell from different locations, `ensureFulfillmentOrders`
makes two parcels at booking time and a booking with no parcel named carries every line. Not
seen on Waimers (one location); worth a look if a second warehouse is added.

## Follow-up (4 Dec, after release 3b5008b61)

The owner still saw RapidShyp Amazon Surface insurance ₹175.33 (89 bps × ₹19,700) on #2117's
/ship page, and a quote with no `declaredValuePaise` still covered ₹19,700.

What was checked on live (read-only):

- `shipments.prepare` for #2117 returns one parcel (no id) with only the mouse and
  `valuePaise` 849900: the draft fix works.
- `shipments.quote` with that value prices every row on ₹8,499: Delhivery Protect ₹34 + GST,
  RapidShyp `courier_rate` ₹75.64 + ₹13.62 GST (89 bps). The open /ship tab, reloaded at
  16:46:20 UTC, shows value ₹8,499 and ₹75.64 + ₹13.62 insurance.
- So the ₹175.33 came from a draft read while the old container still answered (deploy at
  16:45 UTC); the page passes the draft's value as the quote's `declaredValuePaise` unchanged.

Why the first fix still left a hole: `quoteDeclaredValuePaise` with no parcel trusted the value
the caller sent and fell back to the order's total when none (or the whole total) was sent. A
stale draft, or any caller without a value (the bulk flow drops a non-finite one), priced on
₹19,700 though booking declares the lines left.

Fix:

- `unshippedValuePaise` (`insurance.ts`): the order's shipping lines still to ship at their line
  prices, or null when nothing has shipped. With no parcel and some units shipped,
  `quoteDeclaredValuePaise` returns it whatever value was asked.
- `quoteShipments` asks the couriers' rate APIs with that same value (was the asked value or the
  order total), so a courier-side figure that follows the declared value agrees too.
- Booking was already right (shipped units split off, lines declared, recorded insurance priced
  on that value by `bookingInsurancePaise`); the earlier test covers it.

Test: `shipment-details.test.ts`, "a quote that names no value, or the stale whole-order value,
still prices the item left" (failed before: cover ₹19,700). File run: 8 passed. Typecheck: api
clean; core has only the existing `market-currency-payment.test.ts` errors (not touched).

Not changed: the bulk "Book all" path (`shipments-workspace.service.ts`) still compares rates on
the order total to pick a courier when no route is saved; the booking itself declares the lines.
