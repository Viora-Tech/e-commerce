# Domain detail page: Shopify's status band, compact check rows, Change on the primary

Committed straight to `dev`. No migration, no API change.

- `components/domains/domain-status-banner.tsx`: the status card now opens with an edge-to-edge
  illustration band (10.5rem, pulls out of the card's 1.25rem padding and clips to its top
  radius): a dotted gradient in the status tokens, a half globe rising from the bottom edge and
  a round badge on its crest (tick green, clock amber, "!" red). No visible text; the old
  title and body are its `aria-label` (props are now `tone` + `label`).
- `domain-checks-card.tsx` / `domain-check-row.tsx`: no divider lines between the checks,
  tighter rows (0.5rem padding), rounded hover. No region grid (we do not check regions).
- `domain-target-card.tsx`: Change is the small grey filled button (`secondary`).
  `domain-detail.tsx`: Change now shows on the primary domain too (opens the existing type
  dialog); only an apex that only redirects keeps it hidden.
- Subtitle unchanged: "Added on <date>" for a custom domain (registrar unknown).

Not checked in the running admin: the main checkout's node_modules is behind the lockfile
(`@commerce/dates`, `write-excel-file` and others are not installed), so `next dev` fails to
compile any admin page until `bun install` is run. The band was checked in a standalone
preview with the same markup and tokens.
