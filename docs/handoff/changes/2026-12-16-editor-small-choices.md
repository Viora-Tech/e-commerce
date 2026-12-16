# 16 Dec: three small theme editor changes

## No strip over the footer on short pages

On a page shorter than the screen `main` grows to push the footer down, and the spare room showed
the colour scheme's page colour (near black on a dark device, white on a light one) while the
Blocks sections paint the theme's own background. `PageSpareRoom` (storefront,
`components/theme/page-spare-room.tsx`) now takes that room, in the theme's background, when the
page ends with a Blocks section. Themes without Blocks tokens and imported themes are unchanged.

## A shared preview link lasts 14 days

- `signThemeShareToken` (`packages/core/src/theme/preview-token.ts`) makes the link's token:
  `<exp>.<themeId>.share.<sig>`, one store and one theme. Every other preview keeps its hour.
- Share preview asks `themes.shareToken` for it each time the dialog opens.
- A shared token reads as `shared: true`. It never opens the editor's canvas, its unsaved sections
  or the checkout preview.
- The preview cookie is set again on each page, so a visit longer than an hour stays in the preview.
- A link cannot be cancelled early: nothing is stored. After the theme is deleted the
  link still opens the shop, without that theme. The link passes the store's password page, as previews always did.

## Sample lines in the editor's empty cart

`editorSampleCart` (`apps/storefront/src/lib/editor-sample-cart.ts`) gives the cart page (both kinds),
the theme's cart drawer and the Cart drawer app up to three of the store's newest products while
the cart is empty. Only in the canvas (`x-theme-design-mode`, set by the proxy alone), never saved.
Quantity, Remove, codes and the drawer's add buttons do nothing to them. The Blocks cart page also
draws the Empty state group under the lines, so it can still be designed.

Not covered: the cart markup of an imported Shopify theme, which still shows its empty cart.
The theme's drawer now listens for the bag first, so in the canvas it opens instead of the cart page.
