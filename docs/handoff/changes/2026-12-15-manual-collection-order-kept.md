# Manual collection order is kept (15 Dec 2026)

Saving a product used to delete its row in every manual collection and write it again at position
0, so the product jumped to the top of each of them. Bulk edit and CSV/sheet edits also added at 0.

Now (`packages/core/src/collections/members.ts`):

- `appendToCollections` is the one way to add a product to a manual collection: it joins at the end
  (highest position + 1) and a product already there keeps its place. Used by the product form
  (`setProductCollections`), bulk edit, the automations "Add to collection" action and Ask AI's
  "add to collection". The Shopify import already added at the end and is unchanged.
- `setProductCollections` deletes only the collections that were taken off.
- `collectionOrder` (position, then title, then id) is the one order for a collection's products.
  Used by the storefront collection page, the admin collection page, Liquid themes' collection
  reads and the editor's loop preview, so products that share a position no longer swap places.

No migration. **Existing positions are not repaired**: products already sharing position 0 now show
A to Z among themselves until someone drags the collection into order. A repair is a live write the
owner decides on.

Left as it is: undoing a bulk edit that removed a product from a collection puts it back at the end,
not at its old place. The cart drawer's suggestion picks (`cart-upsell/view.ts`) still order by
position alone.

Tests: `packages/core/src/collections/members.test.ts`.
