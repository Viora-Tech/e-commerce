# api-rs: files round 4 (unswept, 26 Dec)

Branch rust-move. No new crate (lopdf + our pdf_draw/pdf_font). Code: `apps/api-rs/src/procs/files4.rs`;
routes in `kit_routes_files.rs`; `fin_companies.rs` (`companyContracts.pdf`) and `courier_flows3.rs`
(`shipments.label`) call it; `src/ba/onboarding.rs` gains `onboarding.create` refusals.

Now answered in Rust:
- `serials.printStickers`: input, `productOf`, `numbersToPrint` (unique serial keys, every one
  made for this variant, batches marked `sticker_size` / `paper` / `printed_at`), the sticker sheet
  (stickers/layout.ts maths: faces, rows, `stickerName`, `stickerNumberSize`, Code 128 bars on whole
  dots, label / A4 grid / roll pages, dashed cut lines), `/PrintScaling /None`, file
  `stickers-<first>-<dayKey>.pdf`, TS's activity row. Too long for the sticker = 400 without the update
  (TS updates then rolls back). Everything is decided before `heavy('export')`.
- `companyContracts.pdf` for a signed contract: contract-pdf.tsx on one A4 page (summary, blocks,
  signature box + proof, price list up to 12 rows, draft order, footer "Copy <sha>   ·   Page 1 of 1"),
  signed time in IST/UTC as "19 Dec 2026, 10:42 am", `contractFilename`.
- `shipments.label` from the copy in the store's storage.
- `shipments.labelSheet` when every label is a stored PDF: `original` (pages copied) and `a4x4`
  (each drawn page embedded as a Form XObject with pdf-lib's BBox/Matrix, `fitInBox` with the
  quarter turn), skips `not_found` / `cancelled` / `no_label` with the courier's label.
- `onboarding.create`: the signup gate's 403 and the address refusals (SLUG_INVALID / SLUG_RESERVED).

Still handing back (before any write and before the heavy budget):
- Devanagari/CJK text, any page that would break (contract text past one page, price list over 12
  rows), a sticker name or number react-pdf would cut with an ellipsis (3% spare), a store time zone
  other than IST/UTC, a snapshot with an unexpected shape.
- Labels: no stored copy (courier `getLabel`), a public label link, thermal papers (pdf-lib's
  content-stream interpreter trims each label), PNG/JPEG labels, a label lopdf cannot read,
  encrypted or rotated label pages, a skip needing the catalogue name of an app not connected.
- `onboarding.create` with a live invite (consumed then released), with a `profile`, or any good
  address (store, Better Auth organization, seeding, platform route, active organization).
- Not ported, stay on TS: `shipments.manifestSheet` (writes manifest rows; core manifest-pdf.ts),
  `shipments.indiaPostLabel` (shipping-indiapost label.tsx, `shipFromFor`, decrypted courier
  settings), `gstInvoices.makeRecordedPdf` (its plan rebuilds the order through the issue engine),
  `account.setAvatar` (sharp resizes to WebP; no image crate, and the rate limit runs before the
  photo is read, so no refusal can be answered first).

Parity: `PW_ONLY=files4` in `apps/api-rs/tools/parity_writes.ts` (fake S3; sets the two `label_url`
fixtures to the stored-label link on both databases). `cargo check -j 1` only; not built, not swept.
