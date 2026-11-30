# Catalogs: Shopify's product table, compare-at prices, CSV, Assign markets

Straight on `dev`. Reference: Shopify admin → Catalogs → New catalog and its Assign markets
dialog, looked at 1 Dec 2026 without saving anything. Our separate cards with gaps stay.

## Product table (`catalog-price-table-card.tsx`, `catalog-price-rows.tsx`)

- Card is now **Products** with Shopify's **Included / Excluded / All** tabs and search. One row
  per product: tick box, picture, title, SKU or **"5 variants"** (opens the variant rows), store
  price, **Price in AED** and **Compare at price** typed on the row (blank price = Auto: store
  price with the catalog adjustment). The All tab marks each product Included / Excluded.
- Tick rows (or the header box for the page) → **Include in catalog** / **Exclude from
  catalog**. These save at once through `catalogs.setProducts` (`core/markets/catalog-membership.ts`):
  - chosen catalog: adds / removes `catalog_product` rows; a product a chosen collection brings
    is refused with its name ("Remove the collection under Products to exclude it");
  - all-products catalog: excluding turns "all products" off and names every other product,
    so new products are no longer added by themselves (what Shopify's "Automatically include
    new products" off means).
  The form takes the new products without becoming dirty. While the Products card has unsaved
  picks, the tick boxes are off and the card says to save or discard first.
- `catalogs.productPrices` takes `tab` (`included` | `excluded` | `all`) and returns
  `included`, each variant's `sku` and `mrpPaise`. The old `included` boolean still works.

## Compare-at prices (migration 0283_catalog_compare_at)

- `catalog.include_compare_at` (boolean, default true) and `catalog_price.compare_at_minor`
  (bigint, null = none, check > 0). Additive.
- Pricing card: **Include compare-at price** switch beside the adjustment. On (default, what
  happened before): compare-at prices convert with the same rate, adjustment and rounding as the
  price. Off: shoppers in the catalog's markets see no compare-at price, except fixed ones.
- A fixed price can carry its own compare-at price (typed in the table, or imported). A variant
  with a fixed price shows its own compare-at price or none, as Shopify does. A compare-at
  price at or below its price is refused (core and the form).
- Server side only: `storeMarketCatalogs` (moved with `unsoldInMarket` to
  `core/markets/catalog-storefront.ts`) reads both, `withCatalogPricing` puts them on the
  market's `MarketPricing` (`compareAtFixedMinor`, `hideCompareAt`), and the storefront uses the
  new `presentmentCompareAtMinor` / `presentmentCompareAtCents` (`@commerce/money`) in the Liquid
  product data (`product-data.ts`) and the React `Price` block (cards, product page, sticky add
  to cart). Rupee markets are unchanged (a catalog there only chooses products; the switch off
  is refused for one like the adjustment). Checkout still charges rupees, as before.

## CSV Export / Import (`catalog-csv-actions.tsx`, `core/markets/catalog-price-csv.ts`)

- **Export** beside the Products heading: every live variant, columns Handle, Title, Variant
  title, Variant SKU, Included (Yes/No), Price, Compare-at price, Currency. Price columns hold
  the catalog's saved fixed prices; blank means Auto.
- **Import** (needs a market abroad, its currency): `catalogs.matchPriceCsv` reads the file and
  matches rows by Variant SKU, else Handle + Variant title (Handle alone for one variant). It
  writes nothing: matched prices go into the form, a blank Price clears that variant's fixed
  price, and the merchant saves. Skipped rows come back with their line and reason (toast).

## Assign markets (`catalog-assign-markets-dialog.tsx`)

- "Add a market" opens Shopify's **Assign markets**: search, **Regions / B2B / Channels** tabs,
  a tick per market, Cancel / Done.
- B2B and Channels show Shopify's empty text ("Your store doesn't have any markets of this type
  yet."). Not built: our markets are regions only. Companies (B2B) have no catalog link, and the
  storefront does not know a shopper's company when it prices; sales channels (Meta, Google,
  ChatGPT feeds) send rupee store prices from the product, so a catalog there would need the
  feeds to filter and price by catalog. Both are their own projects.

## Tests

- `core/markets/catalog-shopify-features.test.ts` (include / exclude, All tab, compare-at
  through to storefront pricing, CSV export and matching), `catalogs.test.ts` updated,
  `money/test/presentment-compare-at.test.ts`, `blocks/test/market-prices.test.tsx` still passes.
