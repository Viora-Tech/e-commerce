# Settings › Domains list copies Shopify's

- No intro line under "Domains"; Connect existing stays at the right of the title.
- One compact table in our card (`domains-settings.tsx` + new `domain-list-row.tsx`): a grey,
  rounded header row (Domain / Status), 2.375rem rows with no dividers, the primary domain with a
  globe and the outline "Primary" badge, status pills without the dot (`DomainStatusBadge dot`).
- Redirecting domains hang under the primary, joined by rounded tree lines, with a link glyph.
- The "…" menu is gone: Preview (eye, live domains only) and Edit (pencil → detail) show on row
  hover, as on Shopify; the whole row still opens the domain.
- `SettingsTable` is untouched (other settings lists still use it).
