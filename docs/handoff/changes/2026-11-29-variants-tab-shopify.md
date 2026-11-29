# Product page: Variants tab in Shopify's layout

Committed straight to `dev`. No migration. Owner approved all 8 changes on 29 Nov 2026 (Figma
admin file, page "Product · Variants review (29 Nov)", frames 2 and 3). Only the Variants card
changed; the rest of the product page is as it was.

## What changed (`apps/admin/src/components/products/`)

1. **Stacked options** (`option-chip.tsx`, `variant-option-list.tsx`): one bordered list, each
   row a drag grip, the option name, then every value chip (no "+N more", no pencil). The grip
   reorders options with the shared `SortableStack` (dnd-kit); the variants follow, because
   `reconcileVariants` matches rows by option name (tests added).
2. **Inline edit** (`option-editor.tsx`, `option-value-row.tsx`): click a row to open it: Option
   name, each value as a field with a grip (reorder values) and a bin, "Add another value"
   (Enter, comma or leaving the field adds it, store and common values offered), red Delete,
   Done. Renaming a value lands when the field is left: the variants using it are renamed first
   so they keep their ids, prices and stock (`option-values.ts`). A rename to another value's
   name is refused (field turns red). Unfinished options stay open; 3-option limit and the
   "drops stock" confirmation unchanged.
3. **Header**: "Variants" (no count chip), a ⋯ menu with Suggest SKUs, "+ Add variant". "Add
   another option" / "Add options like size or colour" is a link under the options.
   **Add variant** (`variant-add-dialog.tsx`) asks one value per option: a new value joins its
   option (building its rows, as the matrix always did); a combination of existing values that
   was deleted comes back as one row (`withVariant` in `variant-reconcile.ts`, wired in
   `product-form.tsx` as `onAddVariant`); an existing one is refused.
4. **Toolbar** (`variant-toolbar.tsx`): "Group by [Model ▾]" pill (dropdown) on the left; a small
   search/filter icon button on the right opens the search field (Esc or X closes and clears).
5. **Columns**: Variant (picture + name) · Price · Available. MRP and SKU left the table; they
   stay on the variant's own page (Pricing and Inventory cards) and in the bulk bar.
6. **Group rows** (`variant-group-row.tsx`): picture (first image a variant of the group uses),
   name, "N variants", a price box that sets every variant of the group (shows the shared price,
   or the range as placeholder when they differ), total available, chevron on the right.
7. **Child rows** (`variant-matrix-row.tsx`): indented, small picture (images dialog as before),
   name linking to the variant page, price box, available box.
8. **Footer**: "Total inventory at all locations: N available" (sellable stock is summed over
   locations; the product page has no per-location stock), margin line kept on the right.

Kept: bulk select bar and bulk edits, images dialog, preorder/hidden/own-box chips, zero-price
warning, links to variant pages (the pencil column is gone; the name is the link).

## Known gaps

- Available stays an editable box on variant rows (Figma shows plain text) so inline stock
  editing keeps working.
- Renaming a value can bring back a deleted combination of that value (reconcile sees the new
  name as a new value).
- Copy: `data/product-form-variants.ts`, `data/product-form.ts` (`variantGroups`), Hindi in
  `data/hi/product-form.ts`.
