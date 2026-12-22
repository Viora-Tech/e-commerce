# Edit order: search above the items, Browse button (22 Dec 2026)

Owner asked on 21 Dec: on Edit order (`/orders/<id>/edit`) the "Search products to add" field sat
under the item rows and there was no Browse button.

- `apps/admin/src/components/orders/edit/edit-lines-card.tsx`: the search now sits above the items.
  A new Browse button opens the existing product picker `SelectProductsDialog` (the one draft orders
  use), unchanged. Every ticked variant is added like a search pick: a variant already added gets one
  more, new ones start at quantity 1 at the catalogue price (₹0 when it has none). Gift cards are left
  out, like the search. Search and picker share one helper (`withAdded`), so several picks at once
  don't overwrite each other.
- `apps/admin/src/components/orders/edit/edit-add-search.tsx`: field and Browse button in one row
  (same layout as the draft's), with a new `onBrowse` prop.
- Copy: `browse` in `apps/admin/src/data/order-edit.ts` and Hindi `देखें` (same word as drafts) in
  `apps/admin/src/data/hi/order-edit.ts`.
- "Add custom item" stays in the card header.

Note: the picker lists products of any status with its own filter (as on drafts), while the inline
search only finds live products.
