# Shared stock: a variant can take its stock from another variant (pack sizes)

Committed straight to `dev`. Migration `0289_variant_shared_stock` (applied to the local DB only).

## What changed

- Owner's case (Waimers, ClawGear x Waizowl skates): packs of 20/40/80/160 are cut from the
  same sheets. A variant can now "take stock from" another variant of the same product, N pieces
  per sale (Speed / 40 uses 2 of Speed / 20). The source holds the real count.
- Rules: same product only, not itself, one level only (a variant that takes stock from another
  cannot be a source, and a source cannot be linked), pieces per sale a whole number 1 to 10,000.
  Pure rules: `packages/core/src/inventory/shared-stock-rules.ts` (`linkedAvailable`,
  `sourceQuantity`, `stockLinkProblem`, `sharedStockNote`).
- Reads: migration 0289 adds `variant.stock_source_variant_id` / `stock_multiplier` and two
  triggers on `inventory_level`. The linked variant's rows are a mirror:
  on_hand = floor(source available / pieces) per location, reserved = 0, incoming =
  floor(source incoming / pieces). `inventory_level_stock_link_follow` (AFTER, on the source)
  re-mirrors; `inventory_level_stock_link_guard` (BEFORE, on a linked row) puts any direct write
  back to the mirror, so a missed write path is ignored instead of drifting. Because every
  reader already sums `inventory_level`, the storefront (sold out, buy buttons, cart limits),
  checkout preview, admin product/variant pages, inventory list, low-stock counts and Automations
  stock events all see the pack's sellable count with no code change.
- Writes: one helper, `routeStockMove` + `stockLinkOf` in `packages/core/src/inventory/shared-stock.ts`,
  turns a move on a pack into quantity × pieces on the source, with the history note
  "Via Speed / 40, 2 per unit". Routed through it:
  - `order/routing-service.ts`: `planRoute` reads and locks the source's rows (a pack sees
    floor(free / pieces), and a second pack line in the same order sees what the first held),
    `holdAt` and `releaseReserved` hold/release on the source. `ReservedUnits` keep the pack's id.
  - `order/committed-stock.ts`: pack (ship), write-off, unship, recommit, release, takeover hold,
    all via `landing()`; history rows are on the source with the note.
  - `inventory/levels.ts`: `adjustStock` (returns restock, PO receiving, bulk "Adjust by"),
    `adjustIncoming` (PO incoming) go to the source × pieces. `setStock` ("Set to", product save)
    on a pack is ignored (it has no own count).
  - `inventory/stock-events.ts`: `watchStockCrossings` also watches the source and its other
    packs (`stockFamilyIds`), so selling one pack can raise low/out for its siblings.
  - API `products.updateVariant` ignores `onHand` for a pack; products list "available" counts
    only variants with their own stock (packs would double count the same pieces).
- Linking (`setStockSource`): writes off the pack's own count with a history row "Now takes stock
  from <source>", then `stock_link_resync`. Unlinking leaves the pack at 0 until counted.
- API: `products.setStockSource({ variantId, sourceVariantId | null, multiplier })`
  (INVENTORY_WRITE); `products.get` returns `stockSourceVariantId` and `stockMultiplier`.
- Admin: variant page has a new "Shared stock" card (`variant-shared-stock-fields.tsx`, shadcn
  Select + "Pieces per sale", its own Save button because it moves stock). While linked, the
  Inventory card's quantity field is replaced by "Uses N pieces of <source> per sale. Can sell X
  now." Copy in `apps/admin/src/data/shared-stock.ts` with the Hindi overlay.

## Tests

- `packages/core/src/inventory/shared-stock-rules.test.ts` (pure maths and rules) and
  `packages/core/src/inventory/shared-stock.test.ts` (mirror triggers, reserve/release × pieces,
  two packs of one source in one order, pack/release/return restock with history notes, ignored
  direct writes, link rules, unlink). Run here: pass.
- Also run here and passing: `order/committed-stock`, `order/routing-service`,
  `order/place-order`, `order/fulfillment-orders`, `inventory/inventory`, `inventory/stock`,
  `returns/returns`, `automations/emitters`; admin `lib/i18n.test.ts`. Typecheck: db, core, api,
  admin (core shows only the existing errors in `payments/market-currency-payment.test.ts`).
- Note: the test template DBs (`commerce_test_core*`) were migrated before a fix to
  `stock_link_mirror` (the insert needed `gen_random_uuid()` for `id`); the function was replaced
  in them by hand. A fresh template gets the final migration.

## Left to do / for the owner to check

- The product page's Variants tab still shows a stock field for a pack; a typed number there is
  ignored on save. Only the variant page shows the read-only text.
- Changing pieces per sale or unlinking while orders for the pack are open: their release or
  packing uses the new setting (an old reservation of 2 × 2 released after a change to × 4
  would release 8). Change links when the pack has no open orders.
- `inventory.restocked` (back in stock app) fires for the source only, not for its packs.
- The inventory page's Committed column reads 0 for a pack (the source carries it).
- Archiving a source variant leaves its packs linked to it.
