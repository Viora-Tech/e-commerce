# Forms: Agreement and Signature fields

**What:** two new field types in the form builder (Forms app).

- **Agreement**: a tick box with the merchant's words. The words go in the field's help box
  (shown as "Agreement text" in the builder); empty uses the label. `{field_key}` in the words fills
  in live from that field's answer, e.g. "I confirm that {company_name} authorizes Viora India…".
  A blank answer shows `____`; an unknown key stays as typed. When ticked, the submission keeps
  `{ agreed: true, text: <the filled-in words>, at: <ISO time> }`. A required one that is not ticked
  is refused with the error `agree` ("Tick the box to agree.").
- **Signature**: the contracts signing box (same 600×200 box, points, `SignatureSchema` rules:
  whole numbers in the box, at most 60 strokes / 500 points a stroke / 4,000 points, less ink than
  a tap is refused) and a "Full name" box under it. The post carries the points as JSON under the
  field's key and the name under `<key>.name`. The submission keeps
  `{ name, strokes, at }`. Errors: `signature` (nothing drawn, a tap, bad or too big drawing) and
  `signatureName` (name shorter than 2). Not required + nothing at all = fine.

Submissions are JSON (`custom_form_submission.data`), so **no migration**: `data` is now
`Record<string, FormAnswer>` (text, or one of the two objects).

**Where:**
- `packages/plugin-forms/src/custom-form-types.ts`: the two types, `AgreementAnswer`,
  `SignatureAnswer`, `FormAnswer`, `agreementText`, `readSignature`, `signatureError`,
  `signerNameKey`, `AGREED`, `answerLine` ("Agreed at <time>" / "Signed by <name> at <time>"),
  `isAgreement` / `isSignature`. `cleanFields` drops a placeholder on an agreement (a signature
  keeps it for the name box).
- `custom-forms.ts`: `checkSubmission` (new `now` argument for tests) stores the two answers;
  `submissionsCsv` and `submissionText` (the store's email) use `answerLine`. `schema.ts` type only.
- `packages/api/src/routers/forms.ts`: nothing to change; its `type` enum is `FORM_FIELD_TYPES`.
- Rust `apps/api-rs/src/procs/forms_rs.rs`: `clean_fields` takes the two types (placeholder rule
  as TS); the CSV export writes the same "Agreed at" / "Signed by" cells (any other non-text answer
  is now a blank cell, as TS); `zod/in_forms_custom_update.json` enum has the two types.
  storefront-rs does not serve forms, so no hand-back was needed.
- Shop: `custom-form-agreement.tsx` and `custom-form-signature.tsx` (new), `custom-form-page.tsx`
  (state, browser check, wiring), `custom-form-field.tsx` (skips the two), `data/custom-form.ts`
  (words). `contract/signature-pad.tsx` takes a `noteId` (default unchanged) so a form can hold it.
- Admin: `form-field-row.tsx` (types; "Agreement text" box with the `{key}` hint; "Name box
  placeholder" on a signature), `form-preview.tsx` (tick box with filled words; sign box + name),
  `submission-sheet.tsx` (agreed words + "Agreed at"; the drawn signature via
  `contracts/signature-drawing.tsx` + "Signed by <name> at <time>"), `form-submissions.tsx`
  (search reads `answerLine`), `data/forms.ts`.

**Checks:** `cargo test --bin api-rs forms_rs` 6 passed (new `agreement_and_signature_fields_like_ts`,
`update_input_program` extended). New pure test file
`packages/plugin-forms/test/custom-form-answers.test.ts`: 7 passed (run with
`bun --no-env-file test`, no database). Type check of plugin-forms (src + tests) and the shop's
custom-form files clean with a scratch tsconfig; admin files only partly (the API's types did not
resolve there). `lint:shadcn` 0 errors; `lint:components` nothing on these files. Not seen in a
browser.
