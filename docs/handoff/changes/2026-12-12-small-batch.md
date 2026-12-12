# Small batch (12 Dec 2026)

Six owner items, one commit each on `dev`.

## 1. Print label in the Orders list row ⋯

- `orders.list` / `orders.listPage` rows carry `labelHref`: the order's own newest booking
  (one `latestShipment(json_build_object(...), false)` column), turned into the order page's
  link by `rowLabelHref` (`packages/api/src/services/order-list-page.service.ts`), which uses
  core `shipmentLabelUrl` (RapidShyp and keyed Delhivery links go through
  `/api/shipments/:id/label`). Null once the booking is cancelled, delivered or back (RTO).
- Row ⋯ shows **Print label** (Ship group, new tab) only when `labelHref` is set and the order
  is not a read-only import (`apps/admin/src/components/orders/order-row-menu.tsx`).
- Also fixed a typecheck error in the same file from the Resend confirmation commit
  (`confirmationResendBlock` got the row with optional `importedFrom` / `email`).
- Test: `packages/api/test/order-list-label-href.test.ts`.
