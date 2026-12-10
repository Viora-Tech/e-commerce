# Bulk Create shipment: book the shopper's checkout route like the order page (10 Dec)

## Symptom

On live (Waimers), bulk Create shipment for #2572 said "Delhivery Surface can't be booked"
(`checkout_route`), and #2571's row editor listed only "Delhivery" and "RapidShyp" rows. The
order page for #2572 booked Delhivery Surface fine.

## Root cause

- The bulk screen and the order page send the same quote request (same pickup place, weight,
  declared value, payment). The difference is load: `quoteShipments` asked every order at once
  (`Promise.all`), so a batch fires every courier's calls for every order together (Delhivery
  alone: Surface, Express, two transit-day calls and serviceability per order).
- When a courier's service list (`quoteOptions`) fails on that ask (timeout or 429),
  `compareCourierRates` falls back to one plain row per courier (`quoteSingle`: key
  `delhivery`, `serviceId` null, label "Delhivery"). That is what the bulk dropdown showed:
  plain "Delhivery" and "RapidShyp" rows, with no "Delhivery Surface" or carrier rows.
- `bookingPlan` matches the saved route by key (`delhivery:S`, `rowMatches` in
  `delivery-options/booking.ts`). The plain row never matches, so `chosenProblem` is
  `not_offered`, no row gets `chosenAtCheckout`, and `rulePick` in `bulk-ship-state.ts` leaves
  the order on the `checkout_route` problem.

## Fix

- `packages/core/src/shipping/courier-rates.ts`: `lostServiceList(rows, providers)` (a courier
  that lists services answered with only its plain row) and `quoteInTurns(items, limit, quote,
  lost)` (a few at a time, then once more alone for each answer that lost a list, keeping the
  first answer if the second ask fails).
- `packages/api/src/services/create-shipment.service.ts` `quoteShipments`: orders are quoted 4
  at a time (`QUOTE_ORDERS_AT_ONCE`), and an order whose courier lost its service list is asked
  again on its own, like the order page asks.

## Tests

`packages/core/src/shipping/courier-rates.test.ts`: "a courier that lost its service list".

## Check on localhost

- Bulk Create shipment with several Delivery options orders: each row books "Delhivery Surface"
  (the shopper's route), and the row editor's Courier list shows the same rows as the order page.
- A large batch (20+ orders) takes a little longer to price than before (4 orders at a time).
- Not confirmed which upstream error hit on 10 Dec (no courier call logs): 429 or a 6 s timeout.
