# 17 Dec: design faults fixed before the new Waimers theme is published

Items 1 to 6 of the list in `2026-12-16-removals-ask-first.md`. Items 7 to 12 (admin) are still open.

| # | Cause | Now |
| --- | --- | --- |
| 1 | `checkout-palette.css` had two dark blocks, and the one for `data-theme="dark"` lacked the summary card's glass colours, so the light ones showed under white text | Same glass in both. A checkout without `data-theme` still follows the device |
| 2 | `[&_.price__current]`: Tailwind reads `__` as a space and looks for a `<current>` tag | `String.raw` with `price\_\_current` in the card, store and product page styles, and the PIN check |
| 3 | `border-(length:max(…))` becomes `var(max(…))`, which is not CSS | `border-[length:max(0.0625rem,var(--border-width,0.0625rem))]`. The second value is for pages without the theme's tokens, where the line would be 3px |
| 4 | Names, buttons and menus with no room to wrap or shrink | See below |
| 5 | The fields hide their own ring and nothing replaced it | A ring round the product quantity, its two buttons and the 404 search |
| 6 | The pages set a title only, so a shared link carried the home page's name and no text | `lib/page-share.ts` gives the collections list, track order, rewards and every 404 their own title, description and store picture |

Item 4: the collection name is NOT fixed here. Its header is shared with the live theme, so it waits
for the new theme's own collection page. Add to cart goes under the
quantity where they do not fit side by side; an accessory's menu never gets wider than its row; Remove
in the cart goes under the quantity. On a computer the words on black Mosaic tiles stop at a share of
the tile's own width, so "MICE" on a narrow tile is smaller too, not only "ACCESSORIES".

## Reaches the live theme

- The ring on the 404 search field, only while it is in use.
- Not the quantity on the live product page: it is the theme's own section and keeps its look, so it
  still shows no ring.

Saved themes made with Blocks now show the price, border and PIN check styles they always asked for.

Tests: `packages/blocks/test/tailwind-classes.test.ts` (both kinds of dead class),
`apps/storefront/src/lib/checkout-palette.test.ts`, `apps/storefront/src/lib/page-share.test.ts`.
