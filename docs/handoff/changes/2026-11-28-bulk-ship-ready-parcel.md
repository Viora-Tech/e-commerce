# Bulk ship books the ready parcel of an order with pre-order items

Branch `fix/bulk-ship-ready-parcel` (from `origin/dev`). Owner approved 28 Nov 2026 (roadmap
items). No migration.

## What changed

- Bulk ship used to skip every order with more than one parcel. An order that mixes an in-stock
  item (open parcel) with a pre-order item (`on_hold` parcel) now books only the ready parcel;
  the pre-order parcel is left untouched (no split, no hold change). The row says "Ships the
  ready parcel; pre-order items stay on hold".
- Still skipped, with a clear reason: several ready parcels ("Several parcels are ready: book
  them from the order page") and every parcel on hold for pre-order stock (`all_on_hold`).
- `DraftParcel.status` (`open` | `on_hold`, absent = open) is filled by `prepareShipments`
  (`packages/api/src/services/create-shipment.service.ts`). `QuoteRequest`/`QuoteResult` moved
  to `create-shipment.types.ts` (re-exported) to keep the service under 500 lines.
- `bulkParcel(order)` in `apps/admin/src/components/shipments/create-shipment/flow-state.ts`
  picks the parcel; `bulkSplit`, `bulkLines` (`BulkLine.held`) and `use-bulk-ship.ts` use it.
  The booking pins that parcel through `parcelIds`, which `shipments.bulkBook` already honours
  (`parcelsToBook` returns only the pinned parcel).
- Copy: `data/bulk-ship.ts` `readyParcelOnly`, `data/create-shipment.ts` `bulkPackage.blocked`
  (`several_parcels` reworded, `all_on_hold` new), with Hindi.

## Tests

- New `bulk-ship-ready-parcel.test.ts` (9 tests). Run here with `flow-state.test.ts`,
  `bulk-ship-state.test.ts` and `bulk-ship-drawer.test.tsx`: all pass. Typecheck of
  `apps/admin` and `packages/api` clean.

## Left to do / for the owner to check

- On localhost:3200 Orders, tick an order with an in-stock item plus a pre-order item, and Bulk
  ship: the row shows the note, books one label, and the pre-order parcel stays in To ship.
