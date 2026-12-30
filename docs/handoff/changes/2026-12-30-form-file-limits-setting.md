# Forms: max files and max size per file are a setting on each file field

**What:** the form builder's file fields get two boxes, **Max files** (1–10, default 3) and
**Max size per file (MB)** (1–20, default 8). All files of one submission together may be up to
50 MB (was 9 MB). Before, every form had the fixed 3 files / 8 MB / 9 MB.

**Where:**
- `packages/plugin-forms/src/custom-form-types.ts`: `maxFiles` / `maxFileMb` on a field,
  `fileLimits(field)` (defaults filled in), `cleanFields` keeps them on file fields only and clamps
  them, `checkFormFile(file, maxBytes)`, `FORM_LIMITS.postBytes` 50 MB.
- `custom-forms.ts`: `checkSubmission` and `saveSubmission` use each field's limits; the total is
  error `filesTotal`.
- `apps/api-rs/src/procs/forms_rs.rs`: `clean_fields` keeps and clamps the two values like TS (the
  live admin saves forms through Rust); an odd number string hands back.
- Admin builder (`form-field-row.tsx`, `form-preview.tsx`, `data/forms.ts`): the two boxes; the
  file note shows the field's own limits.
- Shop (`custom-form-field.tsx`, `custom-form-page.tsx`, `data/custom-form.ts`): the picker takes
  the field's number of files (single file when 1), the hint and errors name its limits.
- `apps/storefront/next.config.ts`: `experimental.proxyClientMaxBodySize: '55mb'` — the proxy
  buffered only 10 MB of a request body, which is why the old total was 9 MB.

**Checks:** `cargo test --bin api-rs forms_rs` 5 passed (new `file_limits_kept_and_capped_like_ts`).
New TS unit cases in `packages/plugin-forms/test/custom-forms.test.ts`, not run (that file needs the
local database, which was off). No type check: the wt-spa copy predates the Forms app. Not seen in
a browser.

**Fix after release (#1991):** the save schema dropped the two new keys before `cleanFields` saw
them (zod `FormSchema` in `packages/api/src/routers/forms.ts` and its Rust program
`apps/api-rs/src/procs/zod/in_forms_custom_update.json`, both strip unknown keys). Both now take
`maxFiles` (int 1–10) and `maxFileMb` (int 1–20); `update_input_program` test covers it.
