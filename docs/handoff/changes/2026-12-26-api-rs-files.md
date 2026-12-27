# api-rs: file downloads (zip, xlsx, stored PDFs), unswept

Branch rust-move. New crates (owner OK 26 Dec 2026), pure Rust, default features off:
- `zip` 9.10 (`deflate-flate2` only): zip archives;
- `rust_xlsxwriter` 0.107 (no features): the sales register workbook;
- `lopdf` 0.48 (no features): merging stored invoice PDFs for "Print".

Code:
- `apps/api-rs/src/procs/files_out.rs`: zip writer, `zipFiles` naming, PDF merge, `JSON.stringify(v, null, 2)`, JS number text, Excel day serial.
- `apps/api-rs/src/procs/files_gst.rs`: `gstInvoices.gstr1` (GSTR-1 CSVs as a zip), `gstInvoices.returns.salesRegister` (xlsx), `gstInvoices.download`, `bulkDownload`, `bulkPrint` from the stored PDF. The routes stay in `kit_routes_writes.rs`; `fin_gst1.rs` / `fin_gst2.rs` now call this module after their refusals.
- `apps/api-rs/src/procs/files_misc.rs` + `kit_routes_files.rs` (new routes): `themes.download`, `storeData.downloadExport`.
- `storage.rs`: `Provider::get` (S3/R2 GET; 404 = missing; the local folder hands back).
- `kit_batch6.rs`: `parse_theme`, `carry_emi`, `apps_settings`, `packs_of` made `pub(super)`.

Hands back (before any write or budget hit):
- a PDF that is not stored yet, or whose stored object is missing: TS draws it with react-pdf (Inter + Noto Devanagari/CJK fonts, flex layout, logo images), so the layout is not copied;
- the local storage folder (TS reads its own disk);
- the sales register when any invoice series is carried over from a previous system this financial year (the numbering note needs `peekNext` and series formatting);
- reading orders TS takes from row order (two documents at one date and number; two selected documents issued at the same instant);
- a theme file body that is not plain base64; numbers JS prints with an exponent.

Not ported, all PDF drawing (react-pdf / pdf-lib layout, fonts, Devanagari, barcodes): `purchaseOrders.pdf`, `serials.printStickers`, `shipments.indiaPostLabel`, `shipments.labelSheet`, `shipments.manifestSheet` (unrouted, TS answers); `gstInvoices.challans.download`, `getVersionPdf`, `makeRecordedPdf`, `companyContracts.pdf`, the GSTR-3B PDF, `shipments.label` (routed, they keep handing back). `shipments.importCourierBill` reads an uploaded xlsx (multipart input), not in this round.

Parity (sections `files1`, `files2` in `apps/api-rs/tools/parity_writes.ts`, unswept; both start the fake S3 `tools/fake_s3.ts`): a File answer is compared by content, never by bytes: zip = file names (sorted) + each file's content; xlsx = sheet names in order + every cell value (dates as serials; formats, widths, freeze panes not compared); PDF = page count + each page's text (unpdf, whitespace folded); `.json` parsed then masked (the theme manifest's `exportedAt`); the File's name and type exactly; DB rows (printed_at, platform audit row) by the usual full diff. `tsCall` turns a File result into that shape; `rsCall` reads api-rs's multipart answer the same way. Needs `fflate`, `unpdf` and `pdf-lib` resolvable from packages/api (NODE_PATH as in confirm-sweep.sh).

Status: `cargo check -j 1` passes (no errors, no new warnings). Not built into an exe and not swept: the main agent builds and sweeps `files1,files2`.

## Round 2: PDFs drawn in Rust (unswept, 26 Dec)

Status: `cargo check -j 1` passes; not built, not swept. No new crate: the drawing is lopdf (already
added) plus our own TrueType reader/subsetter (`pdf_font.rs`) and a small flexbox + text layout
(`pdf_draw.rs`). Fonts are the same files TS uses, read at run time from `INVOICE_FONTS_DIR`, else
`packages/invoices/fonts` above the working directory (as `fontsDir()`); missing fonts hand back.
Each glyph is drawn from a subset CID font with a ToUnicode map, so pdf.js/unpdf reads the text back;
text nodes are drawn in JSX tree order, one run per line, like react-pdf.

Now answered in Rust:
- `gstInvoices.returns.gstr3b` format pdf (gstr3b-pdf.tsx).
- `purchaseOrders.pdf` (loadPurchaseOrderSheet + purchase-order-pdf.tsx); routed in kit_routes_files.rs.
- `gstInvoices.download` / `bulkDownload` / `bulkPrint` for a document not stored yet or whose
  stored file is gone: drawn (Classic, Minimal or GST compact template), put in the bucket, row set
  ready (`renderAndStore`). All drawing happens before the first write and before `heavy('bulk')`.
- `gstInvoices.getVersionPdf`, `gstInvoices.challans.download` (three marked copies).

Still handing back (501 + fallback, before any write):
- Any page whose content would come near the bottom (6% spare): react-pdf page breaks are not copied.
- Polish templates (polish, polish-centre, polish-right, polish-minimal); a logo or signature picture;
  the e-invoice QR; documents in another currency, with a customer-paid line, or an export currency row.
- Devanagari text (needs fontkit shaping) and CJK text (Noto SC not loaded).
- Purchase orders dated in a time zone other than IST/UTC.
- `gstInvoices.makeRecordedPdf`: its plan (the order rebuilt by the issue engine) still hands back.
- Not done this round: `companyContracts.pdf` (signature path, page footer), `serials.printStickers`,
  `shipments.label` / `labelSheet` / `manifestSheet` / `indiaPostLabel` (courier label files composed
  with pdf-lib, manifests write rows and call couriers).

Parity: PW_ONLY `files3` (reads existing rows) plus the files1 cases that used to hand back.
