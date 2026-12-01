# RapidShyp: an order left approved with no AWB is found with Get Order Info and booked

Committed straight to `dev`. No migration. Follows 2026-12-01-rapidshyp-assign-existing.md.

## What happened (order 2529, 1 Dec 2026, Shadowfax Surface 2 Kg)

1. First click: `create_order` said "already exists" → Track Order: not found → Approve Order
   approved the order and gave its shipment id → Update Order (package) answered HTTP 400 →
   "RapidShyp would not take this parcel's weight and size". The order was now APPROVED on
   RapidShyp with no AWB.
2. Every click after: Track Order still not found (it only sees shipments with an AWB), Approve
   Order `"Order/list already approved"` with no id → "Open order 2529 in RapidShyp and assign
   ... there". Stuck on every retry.

## What changed

- New `src/order-info.ts`: RapidShyp's documented Get Order Info API,
  `GET /rapidshyp/apis/v1/get_orders_info?order_id=<ref>&channel_order_id=<ref>` (same
  `rapidshyp-token` auth; `BookingCalls.get` is the provider's existing `getJson`).
  `readOrderInfo` reads `order_status` and the first non-cancelled `shipment_lines[]` entry
  (`shipment_id`, `awb`, `courier_name` / `parent_courier_name`), tolerating camelCase, a `data`
  wrapper and an empty/null AWB. A failed call is reported, never thrown.
- New `src/existing.ts` (`bookExisting`, moved out of `booking.ts`), new order of calls:
  1. Get Order Info first. Cancelled (order or line status containing "cancel") → the cancelled
     message; shipment with an AWB → that booking, courier name from Get Order Info.
  2. No shipment id there (or the call failed): Track Order by order id, as before.
  3. Update Order (package) BEFORE any Approve Order, so a refused package leaves the order
     unapproved instead of approved-and-stuck. Its `updated_shipment_details[].shipment_id` is used
     as the id when present (`updatePushedPackage` in `src/package.ts` now returns it).
  4. Approve Order only when no lookup gave an id, or Get Order Info's `order_status` looks
     unapproved (`pending|unapproved|unprocessed|new|created`). If it answers "already approved"
     with no id, Get Order Info is asked once more.
  5. `assign_awb` with the picked courier, then pickup and label as before.
  Messages for cancelled orders, courier refusals and "not found" are unchanged. Nothing is
  cancelled and no `2529-2` copy is made. The error reason now lists `get_orders_info: ...` too.
- New `src/finish.ts`: `finishBooking`, `courierName`, `AssignedAwb` moved out of `booking.ts`
  (it is now 354 lines) so `existing.ts` needs no value import from `booking.ts`.

## Tests

- `packages/shipping-rapidshyp/test/rapidshyp.test.ts`, block "a picked courier for an order an
  earlier booking left on RapidShyp": existing tests updated for the new call order
  (`get_orders_info` 404 there = the fallback path; `order_update` before `approve_orders`), plus a
  new "looked up with Get Order Info first" block: approved with no AWB → order_update →
  assign_awb → booked (no approve); AWB + courier shown → already booked; cancelled; Get Order
  Info fails → Track Order; refused package → approve never called; Update Order's shipment id
  used; "already approved" → Get Order Info again; camelCase/`data` reading.
- Run here: package vitest (99 passed), `tsc --noEmit`, biome. The `file-size` sweep already
  fails on `dev` for 19 files (rapidshyp.ts was 870 lines before this change; +1 line here).

## Left to do / for the owner to check

- Not verified against live RapidShyp: the exact Get Order Info answer shape and `order_status`
  values, whether the shipment line carries the courier name before/after AWB, whether
  `assign_awb` works on an order that Get Order Info shows but was never approved.
- Order 2529 itself is already APPROVED. If RapidShyp refuses Update Order for approved orders
  (likely the cause of the 400 on 1 Dec: it came right after the approve), the retry will now stop
  at "would not take this parcel's weight and size" instead of booking. Then set the package in
  RapidShyp's panel and assign Shadowfax there, or decide whether a refused package update on an
  already-approved order should be allowed to go ahead.
