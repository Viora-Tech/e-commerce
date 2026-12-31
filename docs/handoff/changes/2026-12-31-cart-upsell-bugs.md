# Cart drawer: theme colours follow the page's dark mode; keyboard picks are a store rule

Branch `fix/cart-upsell-bugs` (from `origin/dev`). Not pushed.

## 1. "Use theme colours" did not match the shop

**Exact cause.** Waimers' live theme ("Waimers native v2") is an imported Liquid theme, so the
drawer took its colours from the theme's saved settings on the server
(`drawerThemeFromLiquid`): the first colour scheme, white `#ffffff` with purple `#6c3baa` buttons.
Those went into the drawer's inline style as fixed colours. The shop itself opens in dark mode
(its script sets `data-theme="dark"`), and the theme's `snippets/css-variables.liquid` then
switches `--color-bg`, `--color-ink`, `--color-brand`... to the dark scheme (`#0a0a0a`, `#fafafa`,
`#9b6fe0`). The drawer never read those variables, so on a dark page it stayed a white panel with
the light scheme's purple buttons, whatever "Use theme colours" said. The saved own colours are the
same values as the theme's light ones, so switching the setting changed nothing you could see.

**Fix.** When the live imported theme declares our colour variables itself (`--color-bg`,
`--color-ink` and `--color-brand` in its layout or snippets) and the merchant kept the theme's
colours, the storefront drawer reads the page's variables first and keeps the server colours as
fallbacks (`var(--color-bg, #ffffff)`...). Button: `--btn-bg`, then `--color-brand`. Same for the
sticky cart button. Themes with their own names (Dawn) and the merchant's own colours are unchanged;
the admin preview is unchanged (it never gets the flag).

- `packages/core/src/cart-upsell/theme-colours.ts`: `setsPageColourVars`
- `packages/core/src/cart-upsell/theme-look.ts`: `pageVars` on `CartDrawerThemeLook`
- `apps/storefront/src/lib/cart-upsell-request.ts`: passes `pageVars: true` to the drawer
- `packages/blocks/src/components/cart-upsell/cart-upsell-styles.ts`: `drawerAccent`, page variables
- `packages/blocks/src/components/cart-upsell/cart-sticky-button.tsx`, `cart-upsell-types.ts`

Tests: `packages/core/src/cart-upsell/theme-colours.test.ts` (5 new). Type checks: blocks, core
(only the old payments test errors), storefront clean.

## 2. Keyboard in the cart suggests only mice: store setting, not code

Lofree Hyzen has no own picks (Search & discovery related/complementary are empty) and no approved
AI picks: all four AI picks are on the Never suggest list (one is the Hyzen67 wrist rest). So the
next source is the suggestion rules, and the draft "Default cart" has the rule
**Keyboard → Mice, Best sellers, Accessories**. Mice comes first and has far more than 3 buyable
products, so the 3 slots are always mice and the next two collections are never reached. Nothing
changed in the store.
