# Bulk invoice print opens its tab again (1 Dec 2026)

**Bug:** Orders / GST invoices → bulk Print showed no error and opened no tab. The PDF came
back fine, but `saveFile(file, 'open')` called `window.open` only after the merged PDF was made;
for many invoices that took longer than Chrome's ~5 s click allowance, so the popup was blocked
silently.

**Fix:** `openFile(load)` in `apps/admin/src/components/apps/gst-invoices/save-file.ts` opens the
tab at the click, then points it at the PDF when it arrives (a blocked tab falls back to a
download; a failure closes the tab). Used by bulk print (Invoices list and Orders), invoice
Print, the order card's View and the version history.

**Check:** select 20+ invoiced orders → Print invoices: a tab opens straight away and shows the
merged PDF.
