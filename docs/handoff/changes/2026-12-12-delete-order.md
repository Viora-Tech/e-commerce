# Delete order (12 Dec 2026)

Owner request: Shopify-style **Delete order** in the admin, only where it is valid right now.

## What merchants see

- Order page **More actions** and the Orders list row **⋯**: a red **Delete order** (trash icon)
  in the danger group, right after **Cancel order**. Shown only when the order is cancelled,
  archived or a test order (`orderDeletable` in `packages/core/src/order/edit-rules.ts`, shared by
  both menus and the server) AND the member holds `orders.delete`. Imported orders follow the same
  rule. No bulk version.
- Confirm dialog (`apps/admin/src/components/orders/delete-order-dialog.tsx`): "Delete order
  #N?", "cannot be undone", a list of what goes, a stock note and a GST note, and a field "Type N
  to confirm"; the red **Delete order** button stays off until the number matches (a leading `#`
  is accepted). After deleting, the order page goes to the Orders list; the list reloads.
- Role editor: Orders gets a new **Delete** switch (`orders.delete`). Owner always has it;
  Administrator and Staff system roles do not (same pattern as `customers.sign_in_as`). It is
  also in `DEFAULT_APPROVAL_PERMISSIONS` for custom roles that are given it.
- Copy: `data/orders.ts` → `deleteOrder`, `data/order-actions-menu.ts` → `labels.deleteOrder`,
  with Hindi in `data/hi/`.

## Server

`orders.deleteOrder({ id, confirmNumber })` (`packages/api/src/routers/order-delete.ts`,
`can(permissions.ORDERS_DELETE)`), core `deleteOrder` in `packages/core/src/order/delete-order.ts`:

1. Order row locked `for update`, scoped to the store (another store's id: NOT_FOUND).
2. Refused (BAD_REQUEST, plain words) unless cancelled / archived / test; drafts are refused
   ("Drafts are deleted from Drafts.").
3. `confirmNumber` must equal `order.number` ("Type the order number N to delete it.").
4. GST: an issued tax invoice not fully covered by issued credit notes → "Void its GST invoice
   with a credit note first." **Any other numbered GST document** (cancelled invoice, credit
   note, voucher) also refuses: "This order has numbered GST documents (…). They must be kept for
   your GST returns, so the order can't be deleted. Archive it instead." Reason: `invoice.order_id`
   is NOT NULL with a foreign key to `order`, and numbered documents must stay for GSTR-1, so the
   order cannot go while they exist. **Owner decision needed** if voided-invoice orders should be
   deletable: that would need `invoice.order_id` nullable plus the invoice list/reports coping
   with a missing order (not done here).
5. `purgeOrderRows` (new shared helper, `packages/core/src/order/order-purge.ts`, now also used by
   `deleteTestOrders`), then the order row, all in the request's one transaction.
6. Activity log: the normal store-level `store_activity` row via `context.activity.note`
   (action `orders.deleteOrder`, resourceId = old order id, summary "Delete order · #N · ₹total ·
   email", changes.before = number, status, totalPaise, email; actor = who deleted).

### Tables (found from the live FK graph in the local DB, depth 4, plus plain `order_id` columns)

Deleted by the helper: `return_request_line`, `return_request`, `discount_usage` (a still-counted
use is given back to `discount.used_count`), `invoice` rows with `number is null` (queue drafts,
packing slips, confirmations; `invoice_line` / `invoice_version` cascade), `fulfillment_order`
(via `deleteFulfillmentOrders`; `fulfillment_order_line` cascades), `shipment`, `refund`,
`payment`, `notification`, `order_note`, `order_line`, `outbox_event` where
`payload->>'orderId'` is the order, `cart_upsell_event`, `rollout_ab_event`, then `order`.

Deleted by ON DELETE CASCADE: `courier_order`, `shipment_shared_order`, `draft_seen`,
`experiment_event`, `affiliate_commission`, `review_request`.

Kept, link cleared: `gift_card_transaction` (order + payment link), `gift_card` (order + line),
`marketing_automation_run` (order, converted order), `automation_run` (order, converted order;
no FK), `inbox_conversation.attributed_order_id` (no FK). By ON DELETE SET NULL:
`store_credit_entry`, `loyalty_entry`, `loyalty_redemption`, `loyalty_referral.friend_order_id`,
`review`, `pixel_event_log`, `return_request.exchange_order_id`. Ledger rows are kept on purpose
so customer store-credit / loyalty / gift card balances do not silently change.

Not touched: `store_activity` history rows for the order (audit trail), `automation_run.subject_id`.

### Stock

Never changed. A cancelled order restocked at cancel. An archived (not cancelled) or test order
that still holds committed / packed units keeps the inventory numbers as they are; the merchant
adjusts stock by hand if needed (said in the dialog and the guide). `deleteTestOrders` still
cancels live test orders first (unchanged), and still disables gift cards its test orders sold.

### Other

- `discountReleases` moved to `order-purge.ts` (re-exported from `test-orders.ts`).
- `orders.deleteOrder` added to `apps/admin/src/lib/nav-counts.ts` and the generated MCP action
  docs (`bun scripts/gen-mcp-action-docs.ts`).
- No migration.

## Tests

- `packages/api/test/order-delete.test.ts` (DB): cancelled order with payment, refund, parcel,
  shipment, note, notification, outbox row and a GST queue draft deletes with nothing left and an
  activity row; another order untouched; archived completed order deletes; open order refused;
  wrong number refused; issued numbered invoice refused; Staff and Administrator FORBIDDEN.
- `packages/core/src/permissions/statement.test.ts`: `orders.delete` owner-only.
- `apps/admin/src/lib/order-action-menu.test.ts`: Delete shows only for cancelled / archived /
  test (never drafts), red, right after Cancel order.
- Existing `test-orders.test.ts` / `test-orders.pure.test.ts` still pass on the shared helper.
