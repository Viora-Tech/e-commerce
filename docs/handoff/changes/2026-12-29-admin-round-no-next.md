# Admin test round with Next off: four pages fixed in Rust (29 Dec)

The new admin (admin-spa + api-rs) was opened page by page with the Next fallback switched off.
All 149 pages without an id in the address were loaded; 144 worked. Fixed here:

- **Files** (`/content/files`): `media.folders` now answers in Rust (`kit_batch3::media_folders`,
  same query as `listMediaFolders`: usable files counted, ordered by lower(name)).
- **Printed documents** (`/settings/templates`): `documents.templates` now answers in Rust
  (`kit_batch4::documents_templates`: every kind, the store header as `documentStore` builds it,
  and whether the GST invoices app is installed).
- **Email branding** (`/settings/notifications/branding`): when the live theme is an imported
  (Liquid) theme, Rust now finds its logo as `liquidThemeLogoUrl` does: an image setting named like
  "logo" on a header section, else in `config/settings_schema.json` + the import's settings; plain
  variants (dark, mobile, footer...) only when nothing else. No saved header still hands back.
- **Menus "Used in"** (`navigation.themePlacements`): theme JSON with number-like keys no longer hands
  back; Rust walks those keys first, ascending, as JavaScript does.

Still handing back (Next answers today): `account.sessions` when the sign-in is older than
Better Auth's freshAge (TS answers 500 there too).

Checked: release build, each page opened in the new admin with Next off, no new hand-backs.
Detail pages (with ids) are being checked next.
