# Mark as paid on imported (Shopify) orders, shipped or not

Branch `dev`, 11 Dec 2026. No migration.

- **Why.** Order #1317 came over from Shopify as "pending" (₹14,000 due, fulfilled) though the
  customer paid. Imported orders were read-only, `orders.setStatus` refuses them
  (`assertNotImported`), and takeover only allows unshipped imports.
- **Core** `packages/core/src/order/imported-paid.ts` `markImportedOrderPaid(ctx, orderId, author)`:
  locks the order; refuses not found / not imported (a taken-over order uses the normal Mark as
  paid) / cancelled, draft or a payment status other than unpaid, partially_paid, authorized
  (`ImportedOrderNotPayable`); already paid returns as is. Inserts one `manual` captured
  payment for `importedDuePaise` (total less captured), `multiCapture` set when a source capture
  already exists (else `payment_one_capture_per_order` refuses it); sets
  `import_meta.financialStatus = 'paid'` and `checkout_paid_at` (if empty); writes a timeline
  note "Marked as paid by X; ₹Y recorded as a manual payment."; then `recomputeOrderStatuses`,
  whose imported branch derives statuses from `import_meta` and writes no events. No outbox
  event, notification, invoice, stock change or app hook. The order stays imported.
- **Pure rules** in `order/edit-rules.ts` (browser-safe `@commerce/core/order-edit-rules`):
  `canMarkImportedPaid`, `importedDuePaise`, shared by server and admin.
- **API** `orders.markImportedPaid({ orderId })` in `packages/api/src/routers/order-edit.ts`,
  `orders.write` (same grant as Mark as paid via setStatus); service
  `markImportedStoreOrderPaid` in `services/order-edit.service.ts`. MCP action docs regenerated.
- **Admin.** `components/orders/mark-imported-paid-dialog.tsx` (ConfirmDialog stating the amount).
  Shown on the Imported card's footer (next to "Manage this order" when that also applies) and as
  "Mark as paid" in the order page's More actions, Payment group (`order-actions.tsx`, prop
  `importedPaid` from `importedPaidAction` in `order-detail-types.ts`). Copy
  `importedMarkPaidContent` in `data/order-edit.ts` + `data/hi/order-edit.ts`. The orders list row
  menu does not offer it.
- **Caveat.** Re-running the Shopify import on that order rebuilds its payments and
  `import_meta` from Shopify, which undoes this (Shopify still says pending).
- Test: `packages/core/src/order/imported-paid.test.ts`. Not checked in a browser. Order #1317
  on live still needs the button pressed after release.
