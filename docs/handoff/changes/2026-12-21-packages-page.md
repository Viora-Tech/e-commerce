# Packages has its own page

Settings › Shipping & delivery › Packages (`/settings/shipping/packages`), from the approved Figma
section "Settings · Packages v2" (1401:10735). The long boxes form inside Shipping & delivery is
gone; its row opens the page, and the old `?open=boxes` link goes there too. No migration: packages
still live in `store.shipping.boxPresets`.

- **Rules**: `packages/core/src/shipping/packages.ts`. Add, edit, duplicate, make main and delete
  each change one package under a lock on the store row, so two people saving at once both keep
  their change. Every other shipping setting is written back exactly as it was stored.
- **API**: `shipping.packages.*` in `packages/api/src/routers/shipping-packages.ts`, with the same
  permissions as shipping settings and a line in store history for each change. They are also in the
  AI action catalogue.
- **`store.updateShipping` no longer accepts `boxPresets`**: the other shipping forms cannot write
  an old copy of the packages back.
- **Delete** moves the products to the package picked in the popup (main by default) in the same
  transaction. The main package is refused. Setting a box on many products at once waits for a
  running delete, then refuses the removed box.
- **Used by** counts products, not variants, of this store. Products pointing at a package that is
  gone count with main ("+ any with no package"); they are not rewritten.
- **Screens**: `apps/admin/src/components/shipping-packages/`, words in `data/shipping-packages.ts`.
- **Shared table**: `ResourceTable` has an optional `phoneRows` (rows stack on a phone), and it hides
  its sort button on lists where no column can be sorted.

## Limit 20 to 100: careful with a rollback

Code from before this change cannot read shipping settings with more than 20 packages. It would
quietly use **default shipping settings** for that store. Before rolling back past this change,
check no store has more than 20:

```sql
select id, jsonb_array_length(shipping::jsonb -> 'boxPresets') from store
where jsonb_array_length(shipping::jsonb -> 'boxPresets') > 20;
```

From now on the reader accepts any number; only adding checks the limit (`PACKAGES_MAX`).

## Known gap

A product page left open while its package is deleted, and saved after, writes the removed package
back on that product. It then ships in main and is counted there.
