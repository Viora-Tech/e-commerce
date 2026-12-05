# EMI line on product tiles

**5 December 2026, on `dev`.** Follows `2026-12-05-emi-card-ui.md`. The owner asked for the EMI
offer on product tiles in lists too, not only on the product page.

## What changed (shopper side)

- Every product tile (`packages/blocks/src/components/product-card.tsx`: collection grid,
  home grids, search, related products, wishlist) gets one small muted line under the price:
  "or ₹675/month with EMI", or "or from ₹225/month with EMI" when the amount is only the
  price ÷ months estimate. Plain text inside the tile's link: a tap still opens the product.
- The amount is the same one the product page's card names: `emiOfferFor` (plugin-emi) for the
  tile's price, then `tileEmiLine` in `emi-offers-view.ts` (cheapest monthly, whole rupees,
  Indian grouping, estimate flag). Copy: `packages/blocks/src/data/product-card.ts` (`emi`,
  `emiFrom`; shopper copy has no Hindi overlay). CSS: `.product-card__emi` in
  `styles/component-product-card.css` (0.75rem, `--color-muted`, one line).
- No request per tile. The store layout (`app/-s/[storeId]/layout.tsx`) reads the EMI config
  once per page (`storeTileEmi` in `lib/emi-offers.ts`, the same cached `emi-offers` read as
  the product page) and passes it to `EmiTileProvider` (client), which gives every tile a
  function from price to offer through `EmiTileContext` (`packages/blocks/src/emi-tile.ts`).
  Snapmint plans: only if this process already holds them (`keptSnapmintPlanTerms`, never
  waits; on a miss it starts the read in the background). Until then tiles say "from".

## When it shows (`lib/emi-tiles.ts`, `tileEmiConfig`)

All of: the EMI & pay later app installed, on, with a ready provider (`emiOffersConfig`); the
tile's price at or above `minPricePaise` (checked per tile by `emiOfferFor`); the shopper not in
a market abroad (`isAbroad` on the market country header, as the product page); and the theme
switch on.

## Theme setting

- Theme settings → Product cards → "Show EMI on product cards" (`theme.cards.showEmi`, admin
  `card-settings.tsx`, copy in `data/themes.ts` with a new Hindi overlay for the cards group).
- Optional in the schema: unset means the theme's default, resolved by `cardShowsEmi` in
  `packages/blocks/src/sections/imported-defaults.ts`: **on for our own themes, off for an
  imported theme**, same rule as `showEmiHint`. A saved true/false always wins.
- Also a root attribute (`data-card-emi`, `themeRootAttrs`), so switching it off in Customize
  hides the line in the preview at once. Switching it back on in the preview needs a reload
  (the server leaves the line out while it is saved off).
- Imported themes cannot turn it on yet: their Customize shows the theme's own settings panel,
  not ours. On an imported theme the grids are mostly the theme's own Liquid cards anyway.

## Plain-HTML path

`lib/plain-html/*` draws only imported themes' home and `/pages/<handle>`, and only when every
section is the theme's own Liquid: its tiles are the theme's Liquid cards, never ours, and the
setting is off on imported themes. Nothing to draw there, so the path is unchanged.

## Also

- `layout.tsx` was over the 500-line hard cap (547); its data helpers (`previewRequest`,
  `themedRerender`, `liveTheme`, `layoutData`, `liveMarketCount`, `THEME_CART_HIDE_CSS`) moved
  unchanged to `lib/store-layout.ts`.
- `card-settings.tsx`: section order fixed for `lint:components`.

## Tests

- `packages/blocks/test/product-card-emi.test.tsx` (new): line text, "from" wording, inside the
  link, nothing without the page offer / without an offer for the price / without a price,
  rounding, the switch default.
- `apps/storefront/src/lib/emi-tiles.test.ts` (new): app off / not ready, abroad, setting off,
  below and at the minimum price, estimate vs Snapmint plan amounts, Indian grouping, defaults.
- `packages/core/src/theme/theme.test.ts`: `data-card-emi` attribute.
- Ran: those three, `emi-offers-view.test.ts`, `product-card-preorder.test.tsx`, admin
  `i18n.test.ts` and `theme-panel.test.tsx`; typecheck of blocks, storefront, admin (core has
  unrelated existing errors in `market-currency-payment.test.ts`); lint:components clean for
  touched files (layout keeps the 300-line soft warning).

## Checked on localhost:3100

The local store's live theme is the imported Glide, so no line shows there (expected). Through a
preview of the unpublished Waimers theme: `/collections/glasspads` and `/collections/mice` show
the line on all 24 tiles with Snapmint's own plans ("or ₹2,166/month with EMI" on ₹6,499), on
desktop and at 390px; `/us/...` and `/ae/...` show none. That theme's home has no product grid
with products and its product template has no related-products section, so those two were not
seen on screen; they draw the same `ProductCard` inside the same provider.
