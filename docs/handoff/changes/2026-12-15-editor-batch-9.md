# Editor, batch 9 (15 Dec)

Theme editor against the approved Figma section "Editor sidebars · Shopify copy" (file
YmMNC5JOimqg61sI0eFI5a, node 1289:11813), frames 62 to 71, four fixes from testing batch 8 and its two
leftovers. No migration: every new theme key and block setting is optional, and a field added later has
no default but an `unset` value (what a saved section did before it).

## Frames

- **62 to 66 Theme settings groups:** Logo and favicon (second logo for dark pages, phone width),
  Product cards (small live card, shape as drawings), Cart (free shipping line, order note), Social
  media (links checked as typed), Theme style (preset asks first, Undo in the toast).
- **67 Collection page:** was there already (Preview strip with Change, Collection banner, Filters,
  Product card). The group that holds Filters and the cards is now called Product grid on a page that was
  never saved.
- **68 Filters block:** Sidebar, Top bar or Drawer as drawings, Sort menu, Product counts, Colour
  swatches, and a link to Search & discovery › Filters. `FILTERS_WIDE` on the collection and search
  section moves the filters above the products, whatever the saved groups say. Colour dots come from the
  value's name (`swatchColour`), so "Moss" has none.
- **69 Footer group:** a Menu block's row shows its store menu's name (`NAMED_BY_WORDS`). A new Blocks
  theme gets two sections, Footer and Bottom bar, with Policy links at the end (`blocksFooterGroup`).
- **70 Questions lists:** rows named by the question, Open the first item, Allow several open, Icon.
- **71 Search in the list:** finds sections, blocks and list items, and opens the groups they are in.

## Fixes

- A section just added is scrolled into view (`apps/storefront/src/lib/design-reveal.ts`).
- Add section search gives sections with the same name a line that tells them apart (`namesakes`).
- The focal point dialog says when the picture is missing.
- No scrollbar under a product grid set to "On phone: Carousel".
- Custom CSS finds a missing `;` before a line that also lost its `:`.
- Icon, badge and the product title, price and share blocks have their own outline in the canvas.

## Different from the frames

- 62: a logo chosen for the first time shows in the canvas after Save.
- 64: the cart page's free shipping bar now follows the theme's switch too. It ignored it before, so a
  theme saved with it off loses the bar there. Orders keep the note only with Order notes on in Checkout
  settings; the panel says so.
- 67: the banner and the product grid stay blocks of one "Collection page" section, not two sections.
- 68: the link names Search & discovery, where our filters are set, not Navigation. Sort menu is off on
  saved pages because the Toolbar above already has one.
- 69: saved footers are not split. The five footer styles still add one section. The thin line is a row of
  its own in the Bottom bar.
- 70: the colour scheme stays as swatch tiles; Add question is at the top of the list.

## Not done

- `packages/core/src/theme/versions.test.ts` "restores into the drafts only" and
  `apps/admin/src/lib/blocks-theme-defaults.test.ts` (Button has `size` and `phoneFull`, core's copy does
  not) fail; neither comes from this batch.
