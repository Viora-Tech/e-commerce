# Forms app: form builder with share links and private file uploads

**What:** The Forms app now builds forms, not only catching theme contact forms.

- Tables `custom_form` and `custom_form_submission` (migration `0329_custom_forms`, store RLS).
- Admin: **Apps → Forms** lists forms; `[id]` is the builder (details, fields with drag order,
  settings, live preview, copy link, delete); `[id]/submissions` lists answers with a side sheet,
  file downloads and CSV export. Theme contact messages moved to **Apps → Forms → Contact messages**
  (`/apps/forms/contact`), unchanged otherwise.
- Shop: `/forms/<slug>` (internal `/-o/<storeId>/<slug>`, outside the theme, noindex, no-store,
  checkout look with the shop logo) and `POST /forms/<slug>/submit` (multipart; rate limit 5 per
  10 minutes per IP and store; honeypot `company_website_url`; checked again on the server).
- Files: PDF/JPG/PNG, 8 MB each, 3 per field, 9 MB per post; stored privately at
  `stores/<storeId>/private/forms/<formId>/` through `documentStorage`; staff download only
  (`forms.custom.file`).
- Email: outbox event `forms.submission_received` → `contact_message` template, sent to the form's
  notify address or the store contact (TS relay and worker-rs relay both route it).
- Statuses: draft (link 404), active (Live), closed (page says closed, posts refused).

**Rust:** worker-rs relay mirrors the new event; the new API procs and shop pages are Node only.

**Tests:** `packages/plugin-forms/test/custom-forms.test.ts` (rules, CSV, DB save with private file
and outbox event).

**After release:** create the WPC ETA Authorization form on Waimers (owner's OK for the live write).
