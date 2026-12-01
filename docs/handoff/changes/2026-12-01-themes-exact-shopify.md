# Themes page: an exact copy of Shopify's (1 Dec 2026)

Second pass on Online Store › Themes after "this is not exact copy of Shopify". Compared side by
side with Shopify's Online Store page (Cairn & Trail dev store) at the same window size, menus
opened on both. Our one kept difference: separate cards with gaps.

## What changed

- Column 60.5rem wide (Shopify's measured width), 2.5rem between blocks.
- Live theme card (`current-theme-card.tsx`): the theme's picture fills the whole card (16:9,
  the picture opens the editor) with a darkened, softened foot; over it the store's address in
  large white bold, "theme · Last saved: …" and a white Edit theme pill and white ⋯. The desktop +
  phone stage (`theme-preview-stage.tsx`) is gone; `theme-cover-picture.tsx` keeps its fallbacks
  (screenshot, hero posters in turn, swatch; never a broken image) and is also the draft rows'
  thumbnail, which fixes the broken thumbnail on rows.
- ⋯ menus in Shopify's groups and icons: Preview, Rename | Duplicate, Edit code, Download theme
  settings, Import report (imported themes; was a link and an "Imported" chip on the live card)
  | Version history | Delete (drafts). Icons only on Preview, Rename, Version history, Delete.
- Draft rows (`theme-library-row.tsx`): 8rem 16:9 picture, semibold name with its chips,
  "Last saved: …", Shopify's split Publish | ▾ (`publish-split-button.tsx`: the rollout that
  will publish the theme, or "No rollouts found", then Create rollout), Edit theme, ⋯. Rows after
  the first get a rule starting at the name, as Shopify's.
- Rollouts card: Learn more (merchant guide › Rollouts) after the line; picture box on the right
  third, inset like Shopify's.
- Discover themes: header button (Shopify's Visit Theme Store) is Upload theme zip, the same as
  the last tile (Shopify repeats Visit Theme Store there too); tiles say "by Koomerce" (from
  siteConfig) under a semibold name; last tile title at card-title size.
- "Learn more about themes" line under Discover (merchant guide › Online store › Themes).
- Web performance and Section packs stay, below it. Loading skeleton matches the new layout.
- "Last saved" now has Shopify's colon ("Last saved: 25 Nov").

## Left different, and why

- Top bar ⋯ (Manage app, Unpin, Uninstall): the Online Store is not an app here.
- Duplicate in Canvas, Edit default theme content, Connect from GitHub, theme versions/Update:
  no counterpart.
- New opens our Add theme dialog (Shopify's New starts a Canvas AI theme straight away).
- Button look stays our outline buttons (house style, same as the other Shopify-copy pages);
  Shopify's are grey filled.

Checks: biome on the changed files; vitest themes-library, theme-actions-menu,
theme-cover-picture; `tsc --noEmit -p apps/admin` (see the commit for the result).
