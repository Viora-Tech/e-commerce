# Catalogs list on the Orders table (ResourceTable)

Straight on `dev`. No issue. No migration.

## What changed

- Owner, 1 Dec: "we can use the same UI table which we use in orders because Shopify is also
  using that". Markets › Catalogs (`/markets/catalogs`) now draws its list with the shared
  `ResourceTable` (`fill`, so only the rows scroll): the "All" view menu (`ViewSelect`: All,
  Active, Draft with counts), one "Search and filter catalogs" bar (searches title and market
  names), the columns menu, the grey header row, row checkboxes with a bulk bar, and a row click
  that opens the catalog.
- Columns, as Shopify's Catalogs index: Title, Status (green Active badge), Assigned to (the
  markets selling from it), Rollouts (a clock icon while a scheduled, running or paused rollout
  changes the catalog), Price overrides (count of fixed prices), Overall adjustment (percent or
  "None"), Products (right-aligned). Columns live in
  `apps/admin/src/components/catalogs/catalog-columns.tsx`.
- New actions for members with Settings manage: the row ⋯ menu (Set as active / Set as draft /
  Delete, asked first) and the bulk bar (`catalogs-bulk-actions.tsx`: Set as active, Set as
  draft, Delete). They use the existing `catalogs.update` and `catalogs.delete` calls one row at a
  time and refresh the page. Members without manage see no checkboxes or actions.
- The top bar stays the Markets slim bar with Create catalog. No list-level Export or Import:
  only a single catalog's prices export and import exist (on the catalog page), so no buttons
  were faked.
- `app/(admin)/markets/catalogs/page.tsx` also reads unended rollouts (`.catch(() => [])` for
  members without Rollouts access) for the Rollouts column. `loading.tsx` now draws the real
  table loading (`catalogs-skeleton.tsx`). `catalog-row.tsx` is gone.
- Copy: `catalogsContent.columns.rollouts` and `catalogsContent.list` in `data/catalogs.ts`, Hindi
  in `data/hi/catalogs.ts`.

## Tests

- No test covers this list. Admin typecheck, biome on the touched files and the component checker
  (no findings in these files) were run.

## Left to do / for the owner to check

- Check `/markets/catalogs` on localhost: views, search, columns menu, ticking rows, bulk Set as
  draft and Delete, the row ⋯ menu.
- Rollouts (`components/rollouts/rollouts-list.tsx`, `rollout-row.tsx`) still uses its own
  PillTabs plus hand-made table, the same pattern catalogs had; not changed here.
