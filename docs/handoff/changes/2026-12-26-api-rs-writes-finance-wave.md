# api-rs: finance wave (GST invoices, purchasing, expenses, companies, COD/RTO), unswept

Branch rust-move. 69 of the 72 finance procedures in `apps/api-rs/docs/remaining.md` are now routed to Rust, in these new modules:
- `fin_gst1.rs`, `fin_gst2.rs`, `fin_gst2b.rs`
- `fin_purchase.rs`
- `fin_companies.rs`, `fin_codrto.rs`

Inputs come from the `in_fin_*` zod programs. Routes and dispatch arms are in `kit_routes_writes.rs`.

Status: written and compiles (`cargo check --tests`). Not swept yet. The parity sections are `finance1`..`finance5` in `apps/api-rs/tools/parity_writes.ts`. No outside service is called: email, PDF, zip, xlsx, AI and storage steps hand back to TS.

Left on TS (always hand back, so not routed):
- purchaseDocuments.read (AI);
- purchaseDocuments.upload (multipart File input);
- purchaseOrders.pdf (PDF).

Library hand-backs inside routed calls:
- PDF rendering: invoices, credit notes, challans, contracts, getVersionPdf, makeRecordedPdf;
- zip: gstr1, bulkDownload;
- PDF merge: bulkPrint;
- xlsx: salesRegister;
- email sends.

Notes for the sweep:
- finance2's bulk refusals use the `heavy` limiter, so Redis must be up.
- The fixtures put back the store's apps, preferences and invoice settings after each section.
