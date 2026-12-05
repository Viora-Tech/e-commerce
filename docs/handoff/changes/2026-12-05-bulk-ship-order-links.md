# Bulk Create shipment: order numbers are links (5 Dec 2026)

Owner bug: in the bulk Create shipment drawer (Orders → tick orders → More actions → Create
shipment) the order number ("#2475") could not be middle-clicked or Ctrl+clicked to open the order.

## What changed

- `apps/admin/src/components/shipments/create-shipment/bulk-ship-row.tsx`: the order number is a
  `next/link` to `routes.orders.detail(orderId)` with `target="_blank" rel="noopener"`. Left click,
  middle click, Ctrl+click and "Open in new tab" all open the order in a new tab, so the ticked
  orders and their edits in the drawer stay. Same text styles; underline only on hover. The row's
  own click already skips links (`INTERACTIVE`), so clicking the number never opens the row editor,
  and the checkbox sits in its own cell, so it is never toggled.
- `bulk-result.tsx`: the "Skipped" list after booking links its order numbers the same way.
- Copy: `bulkShipContent.openOrder` (link title) in `data/bulk-ship.ts` and `data/hi/bulk-ship.ts`.
- Test: `bulk-ship-drawer.test.tsx` now opens the editor by clicking the order cell (not the
  number) and checks the number is a new-tab link that does not open the editor.

## Left as is

- Shipments list and Weight disputes: their whole rows are already links (ResourceTable `href`).
- NDR tab already links the number. Bulk print card shows no order numbers. The Create pickup
  parcel list shows "#n · AWB" as one copy string; not changed.
