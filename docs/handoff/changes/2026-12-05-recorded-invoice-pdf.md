# "Make PDF" for invoices recorded with Mark invoiced

Committed straight on `dev` (owner, 5 Dec 2026: "yes do it asap"). No migration.

## What changed

- An issued tax invoice recorded with "Mark invoiced" (`source` external, with its number and
  date, `pdf_status` none) gets a **Make PDF** action: on the invoice page header, in the
  Invoices list row's ⋯ menu, and as a link on the order page's GST invoices card. Example:
  Claw Gears #1031, INV/26-27/658 of 3 Nov 2026.
- It draws the PDF with the store's chosen template under the **recorded number and date**. It
  never takes a number, never moves an invoice counter and never moves the date.
- Figures: the order is worked out again with `orderSnapshot` (lines, prices, discounts,
  shipping, buyer, addresses, HSN, CGST/SGST or IGST from the place of supply) and compared
  with the recorded row. Same: the recorded document is printed. Different: the dialog shows
  both sets of figures as a warning and the PDF keeps the recorded amounts (the server refuses
  without `acceptDifference`). Recorded row with no figures at all (taxable, tax and total 0):
  the PDF and the row take the order's (the only case GSTR-1 changes).
- After it is made the row has `pdf_status` ready and a `pdf_key`; it downloads, prints,
  zips, emails and links like any invoice. The list chip reads "Recorded · PDF made in
  Koomerce"; the order timeline gets "Made a PDF for recorded invoice X".
- Refused: cancelled recorded invoices ("Restore it so it is issued again, then make its PDF"),
  Koomerce-issued invoices (they already have one), ones recorded without number and date, and
  a second click. Edit invoice stays locked for external invoices (unchanged).
- The flag is `source = external` and `pdf_status <> 'none'`: `hasPdf` in `record-external.ts`
  is the one rule. `render.ts` (`renderOnce`, `pdfBytes`), `issue.ts` (`regenerateDocument`
  keeps a made PDF re-drawable), `links.ts`, the storefront `documents/[id]` route and the admin
  "Download invoice" order action follow it.
- Code: `packages/plugin-gst-invoices/src/recorded-pdf.ts` (`recordedPdfProblem`,
  `recordedPdfCheck`, `makeRecordedPdf`, `pdfMadeHere`); API `gstInvoices.recordedPdfCheck` and
  `gstInvoices.makeRecordedPdf` in `packages/api/src/routers/gst-invoices-record.ts`; admin
  `make-pdf-dialog.tsx`, `make-pdf-button.tsx`, `invoice-row-menu.tsx` under
  `apps/admin/src/components/apps/gst-invoices/`; copy in `data/gst-already-invoiced.ts` + Hindi.

## Tests

- New `packages/plugin-gst-invoices/test/recorded-pdf.test.ts` (6 tests: recorded number and
  date, counters unchanged, own-series number, cancelled refused, Koomerce-issued refused,
  warning when amounts differ, no-figures row). Run with `record-external`,
  `record-without-details`, `order-states`, `refresh-gst`: 33 passed. Admin `i18n.test.ts`
  passed. Typecheck clean for plugin-gst-invoices, api, admin, storefront.

## Left to do / for the owner to check

- Not checked on localhost (the storefront dev server was running and could not be stopped
  from the agent). Check: Invoices list, ⋯ on a "Recorded · no PDF" row, Make PDF, then
  Download invoice; and the order page card.
- On live after release: open INV/26-27/658 (Claw Gears #1031) and click Make PDF.
