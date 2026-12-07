# Orders pill, Orders › Unfulfilled and Shipments › To book count the same orders

**7 December 2026, on `dev`.** Owner approved. No migration.

The sidebar Orders pill said "18 need shipping" while Orders › Unfulfilled listed 16. The pill
(`readyToShipWhere` in `packages/api/src/services/order-list-page.service.ts`) also counted packed
orders (`fulfillment_status = 'fulfilled'`) whose labels were all cancelled. That extra was added
on 15 Nov so the pill matched Shipments › To book, which had the same extra.

Since today a cancel always unpacks its items (8f71cd886), and `deriveFulfillmentStatus` no longer
puts an order with only cancelled bookings back to unfulfilled (337931a2f, #2531). So an order that
is still packed with only cancelled labels was packed or sent by hand on purpose: it is not "to
ship". The only case that goes back to To ship is a reshipped lost parcel, and the recompute already
stores that order as `unfulfilled`, so no extra rule is needed for it.

## Changes

- `packages/api/src/services/order-list-page.service.ts`: `labelsAllCancelled()` removed; the pill
  (`readyToShipCount`, `orderTiles`, the Orders page "need shipping" count) reads the stored
  fulfilment status only. JSDoc updated. Unused `shipment` import dropped.
- `packages/api/src/services/ready-to-ship.service.ts`: Shipments › To book (`listReadyToShip`,
  `countReadyToShip`, the sidebar Shipments count) had the same "packed but labels all cancelled"
  `or(...)`; removed the same way. Comments updated.
- `apps/admin/src/lib/nav-counts.ts`: comment on `orders.addTracking` now says a reshipped lost
  parcel (not a cancelled label) reads To ship until tracking is added. No code change.
- `packages/api/test/shipments-ready-to-ship.test.ts`: the "lists a packed order again once its
  label was cancelled" test is now the opposite: a packed order with only cancelled labels is not
  listed, a rebooked one is not listed, a reshipped lost parcel (stored `unfulfilled`) is listed,
  and `orders.toShipCount` gives the same 1.

## Still different on purpose

To book only lists paid / partially paid orders that need a courier; the pill also counts
authorised cards and unpaid cash on delivery. That difference was there before and is not changed.

## Old data

Orders whose labels were cancelled the old way (before today, items left packed, like #2477) drop
out of both counts now. Use "Mark as unfulfilled" on them if they still need to ship.

## Checks

- `TEST_WORKERS=1 bunx vitest run test/shipments-ready-to-ship.test.ts test/store-shell.test.ts`
  in `packages/api`: 9 passed.
- `bun run typecheck`: api passes; core only has the known `market-currency-payment.test.ts` error.
- `bunx biome check` on the touched files: clean.
