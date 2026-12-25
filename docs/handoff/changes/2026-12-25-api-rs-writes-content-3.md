# api-rs: content writes, round 3 (25 Dec)

Branch `rust-move`. New file `apps/api-rs/src/procs/kit_writes_content3.rs`, guards in
`kit_routes_writes.rs`, Zod programs `in_notif_branding`, `in_themes_rename`,
`in_themes_duplicate`, and the `content3` section of `tools/parity_writes.ts` (its `mask` now
checks a theme preview token against SETTINGS_SECRET and its clock, like the order links).

Ported (4):

- `notifications.saveBranding`, `notifications.resetBranding`, answered with
  `emailBrandingOverview`: the saved `_branding` row through EmailBrandingSchema, and the theme's
  email look (live theme or legacy `store.theme` through ThemeSchema, the logo made absolute with
  the primary active domain, else the checkout branding logo; width; light scheme's button
  colours). No MJML.
- `themes.rename`, `themes.duplicate`, answered with the library card (`present`): the record,
  imported / unsaved edits / Liquid section count, packs (own, else the store's), covers from the
  saved home page (`templateCovers`), and `previewToken` signed exactly as
  `signThemePreviewToken` (HMAC-SHA256 of `theme-preview:<store>:<theme>:<exp>`, base64url).

Hand-backs, all before any write: a live imported (Liquid) theme for branding (its logo comes
from its own files), duplicating an imported theme (its files are copied too), no
SETTINGS_SECRET, a copy name cut inside a surrogate pair, a numeric object key in the cover search.

Still on TS: `themes.publish`, `thumbnail`, `update`, `create*`, screenshots and imports.
