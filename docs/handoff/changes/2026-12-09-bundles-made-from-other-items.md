# Made from other items: bundles and kits (generalises shared stock)

Committed straight to `dev`. Migration `0290_variant_components` (applied to the local DB and
the test template only).

## What changed

- A variant can be made from one or more component variants of **any product** in the store,
  each with a whole-number quantity. Examples: skates Speed / 40 = Speed / 20 ×2; HMLAB combo =
  Hub ×1 + Short cable ×1 + Long cable ×1. This replaces 0289's single "takes stock from" link
  (`2026-12-09-shared-stock-pack-variants.md`), one feature for every case.
- Rules (`packages/core/src/inventory/shared-stock-rules.ts`, `bundleProblem`): one level only
  (an item cannot be a bundle; a variant other bundles use cannot become one), not itself, no
  duplicates, quantity 1 to 10,000, at most 20 items, items in the same store and not archived.
  An item can still be sold on its own (cables); that lowers the bundle through the mirror.
- Data: new table `variant_component` (id, store_id, variant_id, component_variant_id, quantity,
  created_at; unique (variant_id, component_variant_id); index on component_variant_id; RLS).
  `variant_id` cascades on delete; `component_variant_id` is set null when that variant is
  deleted, so the bundle reads 0 (the card shows "Deleted item") instead of selling short.
- Migration 0290 copies every 0289 link into the table (quantity = old pieces per sale) and
  replaces the trigger functions: `stock_bundle_mirror` (new, one bundle), `stock_link_mirror`
  (now re-mirrors every bundle using a component), `stock_link_resync`,
  `inventory_level_stock_link_guard` and `_follow`, plus a new `variant_component_resync` trigger
  so any recipe change re-mirrors the bundle. Mirror = min over items of floor(item free /
  quantity) per location (incoming the same way); a one-item recipe gives the old numbers
  exactly. `variant.stock_source_variant_id` / `stock_multiplier` stay (not read); a one-item
  recipe of the same product is still written there for a same-day rollback.
- Writes: one helper, `bundlesOf` / `bundleOf` + `routeStockMove` (now returns one move per
  item) in `packages/core/src/inventory/shared-stock.ts`. Notes "Via <bundle>, N per unit".
  Routed through it: `order/routing-service.ts` (plan reads and locks every item's rows; a
  bundle sees the min; a later line sharing an item sees what the first held; hold and release
  per item), `order/committed-stock.ts` (pack, write-off, unship, recommit, release, takeover),
  `inventory/levels.ts` (`adjustStock`: returns, PO receiving, bulk Adjust by; `adjustIncoming`;
  `setStock` ignores a bundle), `inventory/stock-events.ts` (`stockFamilyIds`: items and every
  bundle using them, for low / out). All items move in the caller's transaction: one short item
  refuses the reservation, one item going below zero refuses the adjustment.
- Back in stock: `adjustStock` now also writes `inventory.restocked` for each bundle that went
  from 0 to more at that location when an item (or the bundle) is restocked.
- Cost for profit: `packages/core/src/inventory/bundle-cost.ts` `unitCostSql`: a variant with no
  own cost costs sum(item cost × quantity), null while any item has no cost. Used where a sold
  line snapshots its cost: `place-order-load.ts`, `edit.ts`, `drafts.ts`, `sale-cost-backfill.ts`
  (which now also fills the bundles of a variant that just got its first cost).
- API: `products.setComponents({ variantId, components: [{ variantId, quantity }] })`
  (INVENTORY_WRITE) replaces `products.setStockSource`; empty list = own stock again (left at 0
  until counted). `products.get` variants carry `components` (variantId or null, quantity,
  productId, label) and `usedIn` (bundles using this variant). Products list stock column still
  counts only own-stock variants.
- Admin: the "Shared stock" card is now "Made from other items"
  (`variant-made-from-fields.tsx`): item rows with quantity and remove, "Add item" opens the
  inventory variant picker (search across all products), Save, then "Can sell X now". A variant
  used by bundles shows "Used in: <bundle> ×N" (links) instead. The Inventory card reads "Made
  from: Hub ×1, Cable / Short ×1, Cable / Long ×1. Can sell X now." Copy in
  `apps/admin/src/data/made-from-items.ts` + Hindi.

## Tests

- `packages/core/src/inventory/shared-stock-rules.test.ts` and `shared-stock.test.ts` (skates
  packs seeded through 0290's own copy SQL, so the old numbers are proven; combo of three
  products: min availability, reserve refuses when one item short, two bundles sharing an item,
  an item sold alone lowers the bundle, pack / restock per item with notes, bundle back-in-stock
  event, below-zero refusal, cross-store and one-level rules, cost fallback). Pass.
- Also passing: order committed-stock, routing-service, place-order, fulfillment-orders,
  drafts, edit, profit, profit-service, profit-estimates, sale-cost-backfill; inventory
  inventory, stock; returns; automations emitters. Typecheck db, core (only the existing
  `market-currency-payment.test.ts` errors), api, admin.

## Left to do / for the owner to check

- Changing a recipe while orders for the bundle are open: their release or packing uses the new
  recipe. Change items when the bundle has no open orders.
- The product page's Variants tab still shows a stock field for a bundle (ignored on save).
- The inventory page's Committed column reads 0 for a bundle (its items carry it).
- An untracked item still limits the bundle by its count; give items "Track quantity".
- Archiving an item leaves bundles using it (they keep working from its count).
