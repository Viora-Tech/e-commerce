# Cart drawer Settings (drawer colours) and colour tiles by meaning

Straight onto `dev` from the owner-approved Figma page "Cart app · Settings + colours (29 Nov)"
(file YmMNC5JOimqg61sI0eFI5a, node 1198-163). No migration: the colours live in the existing
`store.apps` JSON.

## Colour tiles

- One mapping of meaning to tint: `apps/admin/src/components/status/tile-tone.ts` (`TILE`,
  `TILE_CLASS`, `TileTone`). Green money/sales/chat, blue carts/orders/guides, violet
  media/AI/design/A-B, amber offers/discounts/waiting, pink customers/rewards/gifts, teal
  shipping/stock, red problems only, grey everything else.
- `IconBadge` takes `tone` from that map (old `warning` still works); sizes stay `md` 2.5rem and
  `sm` 2rem. New `--pink*` and `--teal*` tokens in `packages/ui/src/styles.css`, same recipe as
  violet.
- `StatTile` / `StatStrip` take an optional `icon` + `tone` (a 2rem tile before the label).
- Applied on: cart Home (earnings: upsells green, add-ons pink, orders blue; preview link and A/B
  violet; discounts amber; help green/blue; off-state blue), Carts (row tiles: blue, Version B
  violet), Offers (card title tiles amber), Discounts (row tile by reward: free shipping teal, gift
  pink, money off amber), Sticky cart (design violet, custom CSS grey), Analytics (card title
  tiles), admin Home (metric tiles and Needs you rows), Installed apps (built-ins without a
  company logo get a soft tile, `apps/admin/src/apps/app-tile.ts`; company logos stay), Settings
  index rows.

## Cart drawer Settings

- Nav: Help became Settings (`settings`, gear icon). `help` stays as a page without a nav label and
  opens the same Settings page (`registry.ts`).
- `settings-page.tsx`: Drawer colours card (`drawer-colours-card.tsx`, `colour-row.tsx`) with the
  live drawer preview (`editor-preview.tsx`), then the Help content (`help-section.tsx`, moved from
  the old `help-page.tsx`). Copy: `data/cart-upsell-settings.ts` + Hindi.
- Store-wide setting: `colours` in `CartUpsellSettings` (`app-settings.ts`), schema and merge in
  `packages/core/src/cart-upsell/drawer-colours.ts` (button → accent, button text → accentText,
  savings, background). API: `cartUpsell.drawerColours` / `cartUpsell.saveDrawerColours`
  (`cart-upsell-sticky.ts`).
- `cartDrawerTheme` now returns `{ theme, base, liquid, custom }`; `theme` has the merchant's
  colours on top. The storefront passes a theme to the drawer when the theme is imported (as
  before) or when the merchant set their own colours (our theme's colours with theirs on top, font
  left to the page). With "Use theme colours" on, or nothing saved, nothing changes.
- Test: `packages/core/src/cart-upsell/drawer-colours.test.ts`.
