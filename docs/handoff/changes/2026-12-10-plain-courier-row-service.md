# A courier's plain rate row books a real service (10 Dec)

Follow-up to `2026-12-10-bulk-ship-checkout-route.md`.

## Symptom

When a courier's service list fails (`quoteOptions` timeout or 429), `compareCourierRates`
falls back to one plain row for it (`quoteSingle`: key `delhivery`, `serviceId` null). Booking
that row, on the order page or in bulk, sent no service, so Delhivery used its account default
(no `shipping_mode`) and RapidShyp its priority, whatever the shopper paid for (e.g.
`delhivery:S`). The row was also never "Shopper's pick", so bulk showed "can't be booked".

## Root cause

- `packages/core/src/shipping/delivery-options/booking.ts` `rowMatches` compared only exact
  keys (`delhivery:S`), so the plain row `delhivery` never matched the saved route.
- `packages/core/src/shipping/shipments.ts` `createShipmentForOrder` passed `serviceId` through
  only when the caller named one (admin `book-shipment.ts` and bulk `flow-state.ts`
  `bulkOrders` send nothing for a null `serviceId`). `packages/shipping-delhivery/src/booking.ts`
  then leaves `shipping_mode` out.

## Fix

- `booking.ts`: `savedRouteRow(rows, saved)` replaces `rowMatches`: the exact service row,
  else the plain row of the same courier (never another courier's). `plainRowService(provider,
  { route, ruleDefault })` picks the service for a booking with none: the saved route when it is
  on this courier; else the product rule's default route when it names a service of this
  courier (pinned to it, or one of its fixed `services`, e.g. "Delhivery, Express" → `E`); else
  the courier's `defaultServiceId`; else null (the courier chooses). `ruleDefaultRoute(rules)`.
- `shipments.ts` `createShipmentForOrder`: with no service after `withCourierPick`, it asks
  `plainRowService` (`withPlainService`) and sends that service to `provider.createShipment`.
  The plain name ("Delhivery") gives way to the service's. A saved route reached this way counts
  as on-route (insurance follows checkout, no "booked instead" note).
- `packages/shipping/src/types.ts`: optional `defaultServiceId` and `services` on
  `ShippingProvider`. `DelhiveryProvider`: `defaultServiceId` = the Connect page mode (`S`
  unless Express is on, the same mode `quoteRate` prices the plain row with); `services` =
  Surface and Express.

## Behaviour change to watch

Every Delhivery booking with no service picked (single-courier bulk, automations) now sends
`shipping_mode` explicitly (the Connect page's mode) instead of leaving it to the Delhivery
account's default. RapidShyp and other couriers without `defaultServiceId` are unchanged unless
the shopper's saved route or a pinned rule names their service.

## Tests

- `delivery-options/booking.test.ts` "a courier plain row (its service list failed)".
- `shipments.test.ts`: plain row of the saved route's courier books the saved service; no route
  sends the courier's default.

## Check on localhost

Hard to reproduce (needs a failed service list). A plain "Delhivery" row on an order whose route
is Delhivery Surface shows "Shopper's pick"; booking it creates a Surface shipment.
