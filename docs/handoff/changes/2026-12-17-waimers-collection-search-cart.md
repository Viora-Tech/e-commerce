# New Waimers theme, batch 7: collection, search and cart pages (17 Dec 2026)

The collection, search and cart pages of the local draft "Waimers native v2" are now Blocks pages
matched to the "Live copy (Zero Drift)". The cart drawer is not touched.

| Page | What it has |
| --- | --- |
| Collection | Breadcrumbs, tall lit banner with a huge name and the count, filters in a card that stays in view, chips, Sort by menu, 3 cards across beside the filters and 4 from 100rem, square page numbers, "nothing here" and "no match" boxes. A long name wraps on a phone instead of being cut off |
| Search | Large heading, field and button, then the same filters and cards (no button on the cards, as live), "No results for", and a line before any words are typed |
| Cart | Back arrow, title and count, lines with round steppers, pre-order badge and note, a summary card with the code field, free shipping bar, UPI price and EMI line, a raised Check out, payment logos, the total and Check out pinned over the dock on a phone, empty state |

Related collections sits hidden under the collection: live has none picked. Pick some and unhide it.

Converters: `scripts/waimers-native/convert/listing.ts`, `cart.ts`. Looks: `blocks-listing-styles.ts`,
`blocks-cart-look-styles.ts`. Run one page again with
`bun run --env-file=.env scripts/waimers-native/convert-home.ts --template cart --only main --apply`.

## Wiring

- `loadCartView` (template-render) now returns the cart and the route's own discount code field.
  `blocks-cart-view.ts` also gives the UPI price, the EMI offer and what "Buy again" left out.
- A collection drawn by Blocks gets the same structured data for Google the older section writes.
- `browse-card-pictures.ts`: a listing's cards get as many pictures as their own card asks for (the
  route reads two, so the film strip had no dots). No query for a listing that needs no more.
- `--header-sticky-height` now counts the gap above a floating header, so the filter card and the
  product page's pictures stay clear of it. Headers pinned to the top edge give the same value.
- `KitProductTrail` also draws on a collection page. It drew nothing there before.

## Other themes

Every new setting has no default. All block types were drawn with their defaults in five states,
old code against new: the same markup, except one class on the cart section that does nothing
without the pinned bar, and `KitProductTrail` above. Two changes have no setting: a Blocks
collection page gets the structured data, and Blocks' Check out takes along a code typed but not
applied (only where the code field is on the page).

## Page height, live / draft, and pixels that differ (pictures hidden)

| Page | Computer | Phone |
| --- | --- | --- |
| Collection (mousepads) | 5646 / 5354, 17.8 % | 7070 / 6281, 21.8 % |
| Search (atk) | 4643 / 4679, 5.0 % | 5376 / 5275, 11.8 % |
| Cart, empty | 1475 / 1447, 8.8 % | 2497 / 2327, 12.9 % |
| Cart, two items (height only) | 1732 / 1727 | 3215 / 3067 |

Most of the collection figure is the cards: live keeps an empty line for a rating, ours does not,
so every row after the first sits higher.

## Still different from live

- No Compare tick box: it lives only in the theme's Liquid card and script, with no block behind it.
- Live's rule for 4 across never wins (3 at every width up to 120rem). Ours shows 4 from 100rem, as asked.
- Between 48rem and 61.875rem live has no filters at all; ours has the Filters button under 64rem.
- Picking a filter or a sort order reloads the page at the top; live keeps the place.
- The empty cart's icon is a circle, live's a rounded square.

## Not checked

The UPI line and the free shipping bar (this local store shows neither) and the "Buy again"
notice are covered by tests only. Nothing was taken past the cart to checkout or payment.

Tests: `packages/blocks/test/waimers-listing-cart.test.tsx`.
