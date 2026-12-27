# api-rs: files round 5 (unswept, 26 Dec)

Branch rust-move. No new crate (lopdf, pdf_draw/pdf_font, flate via lopdf). The calls files round 4
left on TS are now answered in Rust:

- `shipments.label` without a stored copy (`files4.rs` `shipment_label_file`): the courier's
  `getLabel` with the store's decrypted key (`courier_core::connected`), RapidShyp's public link
  kept from booking as the fallback (`safe_send`, 15 s, 10 MB, errors = no file), the courier's
  refusal as TS's 400 with `staffLabelMessage` (order number instead of the waybill).
- `shipments.labelSheet` (`files4.rs` `label_sheet` + `fitted_label_sheet`): every paper. Labels
  come from the stored copy, `getLabel`, or the public link; a timeout / busy / rate-limited
  courier or "label not ready" is asked once more after 1.5 s; skips carry `detail`
  (`describeCourierFailureForStaff`). Thermal papers trim each page to its drawing first:
  `files5_pdfbounds.rs` ports label-content-bounds.ts, the content-stream lexer and interpreter,
  the font width reader, the graphics state and `trimToContent`. Files pdf-lib cannot read become
  `unreadable` skips (no object at all, no drawn page, an undecodable filter, no MediaBox).
  A4 uses pdf-lib's `fullPageBoundingBox` (size of the MediaBox from 0,0), copying TS's bug #1963.
- `shipments.manifestSheet` (`files5_manifest.rs`): heavy('export'), the shipments query, groups by
  courier + pickup, reuses a manifest for the same shipments or inserts `shipment_manifest` rows,
  pdf-lib's Helvetica layout with manual paging copied with lopdf (width/kerning tables from
  pdf-lib 1.17.1), `printable` turns other scripts into `?` as TS does, activity row.
- `shipments.indiaPostLabel` (`files5_indiapost.rs`): our India Post label (label.tsx) with
  `shipFromFor`, the decrypted India Post `customerId` only when the courier is connected,
  `decodeLabelRef` for COD/service. A read: no heavy budget, no activity row.
- `gstInvoices.makeRecordedPdf` and `gstInvoices.recordedPdfCheck` (`files5_gst.rs`): `planOf`
  with `orderSnapshot` rebuilt in Rust (sellerFor, documentIssuer, loadSettings, buildDocument on
  gst_document.rs), the PDF from `pdf_invoice::draw`, storage put, guarded row update, invoice
  lines rewritten, order note, activity row. The old `fin_gst2` hand-backs are no longer routed.
- `onboarding.create` in full (`ba/onboarding.rs`): invite claim and release, store row, domains,
  platform route + outbox, Better Auth organization + owner member + active organization, one
  seeding transaction (system roles, owner member, Minimal theme, India market/region, All India
  zone + Standard rate, profile with starter collections, trial plan with the founding lock,
  Automations + Shopify importer apps), then `setActiveOrganization`.

Still handing back (each with its reason in a comment):
- Labels: PNG/JPEG labels (pdf-lib embeds images), a label lopdf cannot read that has objects,
  encrypted labels, LZW or DecodeParms content streams (pdf-lib and lopdf decode them
  differently), a box with a non-number, a public-link network failure (JS error text), a plain
  error from `getLabel` (TS 500), a skip needing the catalogue name of an app not connected.
- India Post: Zod refusals, non-ASCII waybill, two shipments with one number, odd `cod=`,
  undecryptable settings, `shipFromFor` hand-backs, Devanagari/CJK, more than one page.
- GST recorded PDF: one-parcel invoices, exports, foreign-currency payments, logo/signature,
  Polish templates, e-invoice QR, missing glyphs, multi-page, local storage.
- onboarding.create: mobile token, Zod refusals, non-ASCII case changes, Better Auth refusals
  (organization limit, slug used), a resumed store with a legacy theme or with products.
- `account.setAvatar` stays on TS (sharp; no image crate).

Parity: `PW_ONLY=files5` in `apps/api-rs/tools/parity_writes.ts` (fake S3 + courier fake; files4's
courier and thermal cases now expect Rust). `cargo check -j 1` only; not built, not swept.

TS bugs filed: #1963 (A4 label sheet embeds each page from 0,0 whatever its MediaBox; Rust copies it).
Noted, not filed: onboarding leaves the `domain.route_requested` outbox row when Better Auth refuses
the organization (worker skips it); a seeding failure after the organization is made gives the
invite back to a user who already owns an organization (Rust copies both).
