# "Lowest price in the last 30 days" beside a sale price (off by default)

Branch `feat/lowest-30d-price` (from `origin/dev` ad934b655). Migration `0330_variant_price_history`.

## What changed

- Owner (29 Dec): build the EU Omnibus style line, off until the CA confirms. New switch in
  Online store > Preferences > **Sale prices**: "Show the lowest price in the last 30 days"
  (`preferences.pricing.lowestPrice30Days`, default false). Card:
  `apps/admin/src/components/preferences/lowest-price-card.tsx`, copy `data/lowest-price.ts` +
  `data/hi/lowest-price.ts`. The Rust API mirrors the new part (`api-rs/src/procs/store_prefs.rs`)
  so a save through it keeps the key.
- Price history: table `variant_price_history` (store_id, variant_id, price_paise, changed_at),
  written by the trigger `variant_price_history_note` on `variant` (insert, or a real price
  change; a cleared price is skipped), so every write path records it. The migration seeds one
  row per priced variant at migration time. Drizzle: `variantPriceHistory` in `packages/db/src/schema.ts`.
- The value: SQL function `variant_lowest_prior_price(variant_id)`: the lowest price in effect at
  any moment of the 30 days **before the current price began** (the price in effect when that
  window opened included). It does not depend on today's date, so cached pages stay right. Null
  when nothing before the current price is known (every variant until its first change after
  release).
- Read by `withLowestPrices(tx, product, store.preferences)` (`packages/core/src/catalog/lowest-price.ts`):
  no query while the switch is off; on, it adds `lowest30dPaise` to each product page variant.
- Shown under a rupee sale price (compare-at above price) as `<span class="price__lowest">` on:
  the React product page (`Price` in `packages/blocks/src/components/price.tsx`, passed by
  `product-view.tsx` and the Blocks theme `blocks-pdp-price.tsx`), and the plain HTML buy box
  (`apps/storefront/src/lib/plain-html/main-product/html.ts`). Loaded in
  `app/-s/[storeId]/products/[handle]/page.tsx` and `plain-html/main-product/load.ts`.
  Never in a market price (converted or catalog), never without a sale. Style:
  `packages/blocks/src/styles/component-price.css` (`.price__lowest`, own line, muted, 0.75rem);
  the plain box CSS copies (`styles.generated.ts`, Rust `generated/main-product*.css`) were
  regenerated the way `gen_main_product.ts` does (only the new rule added).
- Product cards: not done (would need a lookup per card).
- Rust storefront: does not draw the line yet. While the switch is on, a product page hands back
  with skip reason `lowest-price-30d` (`apps/storefront-rs/src/pages/render/mod.rs`) and Next draws
  it. The Hono product pilot is also not used while the switch is on (`lib/storefront-gate.ts`).
  Port notes in `apps/storefront-rs/docs/pages-progress.md`.

## Tests

- `packages/blocks/test/price-lowest-30d.test.tsx` and
  `apps/storefront/src/lib/plain-html/main-product/lowest-30d.test.ts`: run, pass (in the wt-spa
  test checkout). Also passed: blocks `market-prices`, `blocks-theme-product`, `render`; admin
  `i18n.test.ts`.
- The trigger and function were run on a scratch database (`commerce_test_low30`, dropped after):
  seed row, unchanged price writes nothing, change writes one row, null price skipped, insert
  writes one, window case 700/900/1200/1100 then 800 gives 900.
- tsc clean for core (2 old errors in `market-currency-payment.test.ts`), blocks, storefront,
  admin. `lint:shadcn` 0 errors. storefront-rs `cargo check` clean.
- Not run: core DB tests, migration through `db:migrate`.

## Left to do / for the owner to check

- Turn on only after the CA confirms. After release the line appears only for variants whose
  price changed after the migration ran (history starts then).
- Owner decision: is "30 days before the sale price began" the wanted rule (Omnibus), or simply
  the lowest price of the last 30 calendar days? The second would often equal the sale price.
- Rust parity for the line, and product cards, are later work.
