# Merchant app: create shipment, shipments, shipping actions (19 Dec 2026)

Straight on `dev`, not released. No migration, no new npm package. Design: Figma admin file,
"Mobile app · Merchant" V2, Shipments 1362:765. **Not seen on a phone, and no courier was called**:
checked by reading the code, the type checker, Biome, the component checker and unit tests of the
pure functions.

## Screens (`apps/merchant`)

- **Create shipment** (`src/app/ship/[id].tsx`, `ship-*.tsx`, `lib/ship-flow.ts`,
  `hooks/use-ship-form.ts`): weight, box, cash to collect, insurance, then the couriers with the
  shopper's checkout route first. Same calls as the admin (`shipments.prepare`, `shipments.quote`,
  `orders.createShipment`), same rules as its `flow-state` / `insured-rows`.
- **Order page**: Create shipment follows the admin's rule (`lib/order-actions.ts`), and "…" has
  Book pickup, Hold / Release, Cancel shipment, Return to sender, each only when the server takes it.
- **Shipments** (`src/app/shipments.tsx`, Store tab row): Needs action, Pickup, In transit, search.

## Server

- `shipments.listNdrQueue` (`ORDERS_READ`, read only, paged): failed deliveries with phone, city and what
  the courier takes (`services/ndr-queue.service.ts`). An admin without it shows an error card in
  the app's Needs action tab, so release the admin first.
- `shipments.list` items also carry `serviceLabel` and `providerLabel`.

## No double booking

- `createShipmentForOrder` locks the order and returns the live shipment, so a second call for the
  same parcel does not book again. The app also drops a second tap (`hooks/use-once.ts`), and after a
  lost answer reads the order before Book works again (`hooks/use-book-parcel.ts`).
- Gap: no key goes to the courier. If it booked and our transaction then failed, a retry can make a
  second AWB.
- `shipments.schedulePickup` and `shipments.ndrAction` have no lock on the server. After a lost
  answer the app only lets the sheet be closed.

## Found, not fixed

- Delhivery's `ndrAction` (`packages/shipping-delhivery/src/delhivery.ts`) sends RE-ATTEMPT for
  every action except `change_address`, so "send back" in the admin's failed-delivery list asks
  Delhivery to try again. The app uses `orders.sendBackShipment` for such couriers.

## Left out

- Opening our own label PDFs (needs `expo-file-system` and `expo-sharing`); only `https` labels open.
- Part of a parcel, changing the pickup place, typing an AWB, India Post: on the computer.
- Attempt counts and pictures on shipment rows: the list does not return them.
