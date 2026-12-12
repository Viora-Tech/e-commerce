# Resend order confirmation (order page, row ⋯ and bulk)

Committed straight to `dev`. No migration. Why: from 10 to 12 Dec 2026 the live worker had no
email (SES) settings, so orders #2572 to #2581 got no notifications at all; their outbox events
were used up and never resend.

## What changed

- **Order page More actions** and **Orders list row ⋯**: "Resend order confirmation" in the
  Payment group, right after Send order link (`lib/order-action-menu.ts`, `resendConfirmation`).
  It shows for placed orders (open or completed), not cancelled, not drafts, not imports, that
  have an email, or a phone when the store's WhatsApp is connected. The rule is
  `confirmationResendBlock` in `packages/core/src/order/edit-rules.ts` (pure, used by the
  menus and the server). It opens the "Review email" dialog (`SendMessageDialog`, template
  `order_placed`) with the preview, then Send. Needs Orders: edit.
- **Bulk**: Orders list More actions › "Resend order confirmations" for up to 50 selected
  orders, behind a confirm step (`orders-bulk-dialogs.tsx`). One call to
  `orders.resendConfirmationMany`. The toast says "N confirmations resent, M skipped". Over 50
  selected: a toast asks for fewer.
- **Server**: `orders.resendConfirmation({ id, custom? })` and
  `orders.resendConfirmationMany({ ids })` (ORDERS_WRITE), in
  `packages/api/src/routers/order-messages.ts`. Core: `resendOrderConfirmation` in
  `packages/core/src/notifications/resend-confirmation.ts`. It locks the order row, checks the
  rule, refuses when `order_placed` is switched off in Settings › Notifications, and refuses
  (TOO_MANY_REQUESTS with `nextAt`) when this order had a resend in the last 5 minutes. Then it
  writes outbox `order.placed_resent`, plus `order.paid_resent` when the order was paid after
  placing (COD or transfer marked paid: `checkoutPaidAt` set and not `paysOnlineAtCheckout`,
  the same as placement, where an online checkout sends only `order_placed`). Last, the
  timeline note "Order confirmation resent by <staff name>" (author = staff email). The 5-minute
  limit reads that note, so no new column is needed.
- **How dedupe is bypassed**: both new outbox types are in `REPEATABLE_OUTBOX_EVENTS`, so the
  relay keys the notification job by the outbox row (`key`). That gives a BullMQ job id other
  than the placement's `store:order:order_placed`, and the worker passes `resend: true` to
  `deliverNotification`, which skips the "already sent on this channel" check. The notification
  row (unique on order, channel, template) is upserted, so its status and provider ref show the
  resend. The rows of the 9 missed orders do not exist yet, so they are inserted as usual.
- **Only the message goes again**: the relay marks these jobs `resend: true`
  (`RESEND_OUTBOX_EVENTS`). The worker (`apps/worker/src/notifications.ts`) then skips the team's
  new-order alert, app events and gift card fulfilment for them. The new outbox types have no
  app hook (`OUTBOX_APP_EVENT` null), so automations, pixels and loyalty do not run again.
- The list rows now carry `phone`. The orders and order pages pass `whatsapp` (the WhatsApp
  app is connected) to the menus.

## Tests

- `packages/core/src/notifications/resend-confirmation.test.ts` (new, DB). Covers: queues
  `order_placed`, plus `payment_received` when paid later; the timeline note; refuses cancelled,
  draft, imported and unreachable orders; a phone alone is enough with WhatsApp; the 5-minute
  limit; 3 clicks at the same moment send once; the relay gives each resend its own keyed job
  marked resend; deliver sends again over an existing `sent` row only when resending. Run here:
  8 passed.
- `apps/admin/src/lib/order-action-menu.test.ts`: when the menu item shows, and where it sits.
  Run: 9 passed. `outbox/relay.test.ts` and `notifications/deliver.test.ts` re-run: 20 passed.
- `packages/api/src/mcp/action-docs.generated.ts` was regenerated.

## For the owner

- On live after release: select #2572 to #2581 on Orders, then More actions › Resend order
  confirmations. Orders that are cancelled or have no email are skipped and counted.
- The custom subject and note from the dialog go with `order_placed` only. `payment_received`
  goes with its own words.
