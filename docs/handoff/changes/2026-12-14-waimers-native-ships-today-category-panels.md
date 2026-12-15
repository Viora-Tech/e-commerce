# Waimers native: Ships today at baseline, Category panels converted

Follows `2026-12-13-waimers-native-conversion.md`. Everything is in the LOCAL draft theme
"Waimers native (draft)" (`01a2706d-ffda-76f0-b140-24a9df79333e`); the live theme and live
database were not touched. Commits on `dev`: 1abcf42df, f4ba2ac12.

## shot-diff (section against its live Liquid original)

| Section | Desktop | Phone | Before |
| --- | --- | --- | --- |
| Ships today | 1.54 % | 3.50 % before the noon cut-off, 3.74 % after | 25 % / 74 % |
| Category panels | 2.09 % | 4.64 % | (Liquid) |

    bun run --env-file=.env scripts/waimers-native/shot-diff.ts --paths / \
      --live-sel '[id$="__category_panels"]' --draft-sel '[data-block-id="KitSection-wm-category_panels"]'

Run it from PowerShell: Git Bash rewrites `--paths /` into a Windows path. Live section ids are
`shopify-section-template--…__<key>`, so select them with `[id$="__<key>"]`. The live Ships today
count is fetched after load, so now and then the live shot is taken before it shows up (about
12 %). Run it again when that happens.

## New and additive (all off or unchanged by default)

- **Group and section group options** (`blocks-flow-styles.ts`, `groupLayoutFields`): "Between
  blocks" (none, dot, line) draws a separator centred in the gap of a row, as a pseudo-element, so
  it takes no room; "Scroll sideways on phone" keeps a row on one sideways-scrolling line on a
  phone (no wrap, no stack, no scrollbar). No defaults are written, so saved groups draw the same
  markup.
- **Text "Colour"**: Soft (muted, the default) or Full (the text colour). Setting a Text block's
  colour can't do this, because `colourVars` mixes the muted colour at 72 %.
- **Product count** (`KitStockCount`): a collection's products in stock ("85 products in stock",
  linking to the `filter.v.availability=1` page) or every product ("75 products"), with an
  optional icon and Bold. Data: `loadProductCount(handle, 'stock' | 'all')` on
  `createBlocksConfig`. The storefront answers it with the collection page's own numbers
  (`apps/storefront/src/lib/product-count.ts`, `browseProducts` facets), so it matches the Liquid
  theme exactly. The admin editor has no such loader yet and falls back to `loadProducts`
  (up to 250, counts `available > 0`) or `loadCollections`.
- **Countdown "Strip line" look**: 14 px, bold in the text colour while it runs, soft (muted,
  medium weight) once it has passed (`data-state` on the root). Ships today's lead line uses it,
  so it changes at noon the way the theme does.
- **Expanding panels** (`KitPanels`, which holds `KitPanel`, `kit-panels-styles.ts`): tall picture
  panels in a row. The first is open (3.2 times wider) until the pointer or focus opens another.
  A closed panel shows only its headings, turned to run up the side; its `p` and `svg` fade out.
  On a phone the panels become 170 px full-width rows. It is pure CSS with `:has()`, so it works
  with no script and in the editor. One difference from the theme: when the pointer leaves the
  row, the first panel opens again (the theme's script keeps the last one hovered open). Panel
  headings and small print are sized `!important`, because inside the imported shell the theme's
  unlayered `h2`/`p` rules beat Tailwind's layered utilities.
- **KitSection**: a "Wide" content width (`WIDE_INNER`: at most 1440 px, sides
  `clamp(1.25rem, 2.5vw, 2.5rem)`, the imported theme's `.page-width`). The hairlines fall back
  to 1 px: the Blocks tokens are not on the root inside the imported shell, and a bare
  `var(--border-width)` drew 3 px (`medium`). The other Blocks tokens (`--radius`, fonts) are
  missing there too, so kit pieces add fallbacks where they need them.

## Converters

- `convert/ships-today.ts`: the facts in one row (gap 60, dots, scrolling on a phone). The lead
  is a Countdown in the strip look, the in-stock count is a Product count, and the items are
  Icon + Text groups. Gap 6 next to the 20 px icon (the theme's is 18 px). Padding 12 above and
  10 below, because the Text line is 2 px taller.
- `convert/category-panels.ts`: Section (Wide, column, gap 32), then a centred Group with the
  Heading (h2), then Expanding panels. Each Panel holds: the top line (the block's text, or a
  Product count of every product), then a Group with the Heading and a "Shop" Text with an
  arrow Icon.

## Not done / next

- **Tabbed products** (next home section) needs a Waimers product card: `product-card.liquid`
  is 434 lines with ratings, badges, cursor-scrubbing media and quick add. Decide first whether
  it extends `BlocksProductCard` (a fixed component) or becomes a tree of card leaf blocks. The
  owner's tree rule points to leaves.
- The panel pictures 404 on local (`localhost:3200/uploads/...` is missing on both sides), so
  the pictures and their 1.04 zoom on the open panel are not checked by shot-diff yet.
- Opening the draft in Customize left unsaved edits on home (the Product count totals the
  editor resolves). `convert-home.ts` refuses to run until they are saved or discarded.
- The admin has no `loadProductCount`. It would need an API route; until then the editor's
  numbers can differ slightly from the store's.

Tests: blocks `test/blocks-kit-store.test.tsx` (8), `test/blocks-kit-panels.test.tsx` (4),
`test/blocks-kit.test.tsx` (+1 strip look); admin `customize-picker-kit.test.ts` and
`blocks-theme-defaults.test.ts` still pass. Typecheck: blocks, storefront, admin.
