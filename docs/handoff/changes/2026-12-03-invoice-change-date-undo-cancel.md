# GST invoices: change the invoice date, and undo a cancel

On 3 Dec 2026 a merchant issued 12 tax invoices with the wrong invoice date, cancelled them and
wanted the same numbers back. Neither was possible in the app (Edit invoice kept number and
date fixed; cancelled numbers are never reused), so it was fixed by hand in the database. Now
both are careful in-app actions. No migration.

## What changed

- **Invoice date in Edit invoice.** The edit sheet has an **Invoice date** picker at the top.
  Same lock as editing (not cancelled, month not filed or closed, on or before the GSTR-1 due
  date, no IRN, no credit note, not external). A new date asks for a reason in a confirm popup;
  the change is saved as one edit version ("Invoice date 2 Dec 2026 → 3 Dec 2026") and noted on
  the order timeline. The number never changes.
- **Restore invoice** (undo cancel) on a cancelled tax invoice, in the invoice page's ⋯ menu
  (greyed with the reason when not allowed). Reason required; a new date optional. Allowed only
  while the month is not filed or closed, today is on or before its GSTR-1 due date, there is no
  IRN or credit note, and the order has no other issued tax invoice for the same parcel. A queued
  draft for that order and parcel is deleted in the same transaction (drafts only). The row goes
  back to `issued`, `cancelled_at` and `cancel_reason` are cleared, the replaced snapshot is kept
  as a version, the document is rebuilt like `regenerateDocument` (an invoice already edited by
  hand keeps its edits and only its printed date moves) and the PDF is drawn again. Credit notes
  are out of scope.
- **Series-order rule** (`packages/plugin-gst-invoices/src/invoice-date.ts`): a number may only
  be dated between the nearest lower and higher `seq` in the same GSTIN, series and financial
  year, counting issued and cancelled neighbours (as `latestIssuedDate` does); never in the
  future (60 s slack, as the queue), never outside its financial year; same-day neighbours are
  fine. The target month must be open, not filed and not past its GSTR-1 due date. Checked under
  the store's issue lock. `getEdit` returns the window (`dates`) so the pickers only offer those
  days, with help text such as "Between 2 Dec 2026 and 5 Dec 2026 (the invoices before and after
  this number)".

## Files

- Plugin: `invoice-date.ts` (new), `restore-invoice.ts` (new), `edit-invoice.ts`
  (`checkNewInvoiceDate`, `dateChange`, `editInvoice` takes `invoiceDate`), `server.ts`.
- API: `packages/api/src/routers/gst-invoices-edit.ts`: `getEdit` adds `dates` and `restore`;
  `saveEdit` takes `invoiceDate` (`YYYY-MM-DD`); new `gstInvoices.restore`.
- Admin: `invoice-date-field.tsx`, `restore-invoice-dialog.tsx` (new), `invoice-edit-sheet.tsx`,
  `invoice-detail-actions.tsx`, `invoice-edit-lock.ts`; copy in `data/gst-invoice-edit.ts` and
  its Hindi overlay.
- Merchant guide: `money-and-gst/gst-invoices.mdx`.
- Tests: `packages/plugin-gst-invoices/test/invoice-date.test.ts` (pure, run and passing).
  No database-backed test for `restoreInvoice` / `checkNewInvoiceDate` yet (Docker was off).

## Check on localhost

1. Issue three invoices on different days in one series. Open the middle one, Edit invoice:
   the date picker only offers days between its neighbours; pick one, Save, give a reason.
   The PDF, Edit history and the order timeline show the new date.
2. Cancel an invoice, then ⋯ › Restore invoice: same number back as Issued, PDF redrawn, a
   queued draft for that order (if any) gone from the Queue.
3. Mark the month filed: Restore invoice is greyed with "is marked filed".
