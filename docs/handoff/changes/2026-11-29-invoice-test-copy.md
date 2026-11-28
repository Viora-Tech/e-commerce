# Invoice page: "Send a test copy to me"

Branch `feat/invoice-test-copy` (from `origin/main` 6abc7dfb4). Build #38, approved by the owner
on 29 Nov 2026 ("lets finish that also"). Staff can check any invoice PDF and its email safely:
the same email goes only to the signed-in member's own address, never to the buyer.

- **Admin.** New last item in the invoice page's ⋯ menu, "Send a test copy to me" (note under
  it: "Only to your email, never the buyer"), in `invoice-detail-actions.tsx`. It watches the
  batch like "Email to buyer" and toasts "Test copy sent to <your email>" (or "on its way" when
  the worker is slow). Copy in `apps/admin/src/data/gst-invoice-actions.ts`, Hindi in
  `data/hi/gst-invoice-actions.ts`. The batch polling moved into a shared `watchBatch` helper.
- **API.** `gstInvoices.emailTestCopy({ id })` in
  `packages/api/src/routers/gst-invoices-order-actions.ts`: ORDERS_WRITE plus the `bulk` rate
  limit (same as `bulkEmail`). The recipient is always `context.session.user.email`; the input
  has no address field. Refuses a recorded ("Already invoiced") invoice, which has no PDF.
  Creates an `invoice_batch` row (internal progress only) and queues the usual `email` job with
  `testTo`.
- **Job.** `packages/plugin-gst-invoices/src/email-documents.ts`: with `testTo` the label reads
  "test copy of tax invoice INV/...", so the subject is "Store: your test copy of tax invoice
  ... for order #N" and the intro says the same. It sends through `ctx.notifyTestCopy` and
  never falls back to `ctx.notify` (the batch records a failure if it is missing). No order
  timeline note.
- **Core / worker.** New `deliverTestCopy` (`packages/core/src/notifications/deliver-test-copy.ts`):
  builds the order's template data like the real send, sends by email channels only to the one
  address, and writes no `notification` row, so the order shows no "sent to buyer" message and
  a later real send is never skipped. `AppHookContext.notifyTestCopy` (packages/plugins types)
  and `DispatchDeps.notifyTestCopy` (core plugin events) back it; the worker wires it in
  `apps/worker/src/app-events.ts` (shared `sendOptions` with `notify`).
- The email template itself (`packages/notifications`) is unchanged.
- MCP action docs regenerated (`bun scripts/gen-mcp-action-docs.ts`).

Tests: `packages/api/test/gst-invoice-test-copy.test.ts` (job goes to the session email, never
the buyer's; no order note or notification row; another store's invoice is refused),
`packages/plugin-gst-invoices/test/order-states.test.ts` (job calls only `notifyTestCopy` with
the staff address and the test-copy label, no timeline note, no fallback to the buyer),
`packages/core/src/notifications/deliver-test-copy.test.ts` (staff address only, email only, no
notification row).

Check on localhost: open an issued invoice, ⋯ → "Send a test copy to me"; the email arrives at
your sign-in address with the PDF, and the order's timeline and messages show nothing new.
