# Bulk print of recorded invoices: no more blank PDF (5 Dec 2026, #1842)

On GST invoices › Invoices, ticking invoices and clicking **Print** opened a blank one-page PDF
(owner, live). `bulkPrint` and `bulkDownload` keep only documents with a PDF (`hasPdf`), which
drops invoices recorded with "Mark invoiced" until Make PDF draws one. With nothing left,
`mergePdfs([])` saved an empty document and the zip was empty.

## What changed

- **Refused when nothing has a PDF** (`packages/api/src/routers/gst-invoices-files.ts`).
  `bulkPrint` and `bulkDownload` throw `InvoiceError('no_pdf', ...)` (new code in
  `packages/plugin-gst-invoices/src/issue.ts`), sent as a 400 with "None of the selected invoices
  has a PDF. Recorded invoices need Make PDF first." Both now go through `asOrpc` like `download`.
- **Left-out count** via a new read-only query `gstInvoices.checkBulkPdfs(Selection)` →
  `{ withPdf, skipped }`. Chosen over a file name or response header: the File return stays as
  it is, and the admin can say both messages in the member's language (the server's own error
  stays English for API and MCP callers). It starts with "check", so MCP and the activity log
  treat it as a read with no list edits.
- **Admin** (`invoices-bulk-actions.tsx`). Print and Download zip call `checkBulkPdfs` first.
  None with a PDF: the usual error toast with `gstInvoiceActionsContent.bulk.noPdf`; for Print
  the check runs inside `openFile`, so the tab opened at the click closes. Some left out: the
  file comes as before, then an info toast "2 recorded invoices without a PDF were left out"
  (`bulk.leftOut`). Hindi in `data/hi/gst-invoice-actions.ts`.
- **Defence** (`packages/invoices/src/pdf/render.ts`): `mergePdfs([])` throws.
- `action-docs.generated.ts` regenerated: adds `checkBulkPdfs`, and `recordedPdfCheck`, which
  commit 8e63c616c had not regenerated.

Not changed: single-invoice download, Make PDF, `markPrinted`. The Orders list's bulk "Print
issued invoices" also calls `bulkPrint`; it now shows the server's English error instead of a
blank PDF, with no pre-check (not asked for).

## Tests

- `packages/api/test/gst-bulk-pdf.test.ts` (new): an all-recorded selection is refused by print
  and download, and the check says `{ withPdf: 0, skipped: 2 }`; a mixed one prints and zips, and
  the check says `{ withPdf: 1, skipped: 1 }`. 2 passed.
- `packages/invoices/test/merge-pdfs.test.ts` (new): empty list throws; pages kept in order.
  2 passed.
- Typecheck clean: `invoices`, `plugin-gst-invoices`, `api`, `admin`. `lint:components` clean
  for the touched files.
