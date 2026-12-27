# 26 Dec: api-rs notifications.branding + Search & discovery writes (unswept)

New file `apps/api-rs/src/procs/notify_search.rs`; routes in `kit_routes.rs`;
`kit_batch13::dedupe_groups` made `pub(super)`.

- Ported: `notifications.branding`, `search.boosts.setRules`, `search.boosts.setPins`,
  `search.recommendations.set`, `search.filters.set`.
- Ported by other helpers in the same hours: `notifications.overview` (marketing2),
  `notifications.emailSuppressions` (content10), `search.synonyms.set` (apps8).
- Left on TS: `notifications.preview`, `previewDesign`, `previewBranding`, `sendTest`: all draw
  the email with `renderEmail` (React Email / MJML); Rust has no email renderer.
- Hands back before writing: non-ASCII pin term (NFKC), product ids not in lower-case form,
  picks for a product that is not in the store (TS fails on the foreign key).
- Boost rules: TS stores one `created_at` for all rows and relies on uuidv7 order; Rust adds one
  microsecond per row so the listing keeps the given order. `created_at` differs by microseconds.
- Sweep: `PW_ONLY=search1` in tools/parity_writes.ts (not run yet).
