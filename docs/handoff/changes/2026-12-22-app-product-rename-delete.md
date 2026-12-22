# Phone app: change a product's name, delete a product

Branch `dev` (local commit, not pushed). No migration. The owner found on 21 Dec that the
merchant app could change price, stock and photos but not the name, and could not delete.

## What the owner sees

- Product page → "…" menu → **Change name** (members with `products.write`). A sheet with one
  field; "Use this name" puts the new name in the page header and the save bar ("1 change not
  saved"). **Save** shows it in "Save these changes?" (new name, "Was …") with the other edits.
  Leaving without saving asks first, as for prices.
- Product page → "…" menu → **Delete product**, last and in red (members with
  `products.delete` only). The sheet says "Delete {name}?", that it cannot be undone, and that a
  product that was ever ordered is archived instead. Red Delete button.
  - Deleted: the app goes back to the Products tab and reads the lists again.
  - Archived (it has orders, carts, stock documents or reviews: the server's `deleteProduct`
    rule, same as the web admin): back to the list, and an alert says it was archived and why.
  - Role needs approval: "Sent for approval", the page stays.
  - Unsaved edits on the page are dropped when the delete goes through.

## Code

- Server: `products.update` (packages/api/src/routers/products.ts) now re-syncs automatic
  collections when the title, vendor or type changes, as `products.save` does, so a renamed
  product moves in/out of "title contains …" collections. MCP action docs regenerated.
- App: name is part of the product draft (`lib/product-edit.ts` `title`, `productPatch`), sent
  with the on-the-store switch as one `products.update` (`hooks/use-save-product.ts`).
  New `components/product-name-sheet.tsx`, `components/product-delete-sheet.tsx`,
  `useDeleteProduct` in `hooks/use-products.ts`. `HeaderMenuItem` got an optional `red`.
- Copy: `data/products.ts` `name`, `remove`, `saveSheet.name/was` (+ Hindi).

## Tests

- `packages/api/test/products-rename-delete.test.ts` (local DB): rename changes only the name
  and an automatic collection follows it; empty name refused; delete removes an unordered
  product and archives an ordered one.
- `apps/merchant/test/products.test.ts`: name change counting, the one-patch rule, retry keeps
  an unsaved name, Hindi words present.

Not tried on a phone yet: try it in Expo Go on a test product (not a real one).
