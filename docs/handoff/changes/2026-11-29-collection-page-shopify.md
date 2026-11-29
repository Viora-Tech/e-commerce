# Collection page: left column in Shopify's layout (29 Nov)

Owner asked for the collection detail page's left column to match Shopify's collection page
exactly; the right column stays ours. Reference: Shopify admin collection page (new layout,
captured 29 Nov). Our copy, theme colours and separate rounded cards are kept.

## Left column, top to bottom

1. **Title card** (`collection-title-card.tsx`): image tile (opens the media picker, a small x
   removes it), "Collection title" label over a large title field, then two pills: store
   visibility and theme template. The pills show what is set; the side cards change them.
2. **Description card** (`collection-description-card.tsx`): the rich text editor alone, with
   the "Add a collection description" placeholder.
3. **Collection items** (`collection-products-card.tsx` plus `collection-items-toolbar.tsx`,
   `collection-items-filters.tsx`, `collection-product-tile.tsx`, `collection-product-row.tsx`,
   `collection-items-footer.tsx`, `collection-move-dialog.tsx`): tiles or list toggle, filter
   button (search plus status, shown as chips with Clear all), tiles per row (3 to 6), sort
   order on the right, "60 per page" footer with page arrows when needed. List rows: grip,
   checkbox, position, thumbnail, title, remove. Manual collections keep Add products, remove
   one or several, drag to reorder (list view, manual order) and move by position number.
4. **Metafields** (shared card, now above the search listing as on Shopify).
5. **Search engine listing** (`collection-seo-card.tsx`): image, address and title in a grey
   box, Edit (pencil) opens the fields.

## Right column

Visibility, Collection type, Conditions (moved here from the left, automatic collections only,
as Shopify keeps them on the right), Theme template. The Collection image card is gone; the
image now lives in the title card. The page header no longer repeats the image tile.

## Not matched

- Shopify's "7 channels" pill opens a per-channel publishing list; we have one online store
  switch, so the pill shows Online store or Hidden.
- Drag to reorder works in list view only; tiles move by their position number.
- Tile size, view and per-page choice are not remembered between visits.
- The list drops our old status, stock and price columns because Shopify's list shows title
  only.

Copy: `apps/admin/src/data/collections.ts` (`header`, `description`, `items`) with Hindi in
`apps/admin/src/data/hi/collections.ts`.
