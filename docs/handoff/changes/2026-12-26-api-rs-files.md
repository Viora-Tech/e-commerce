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
