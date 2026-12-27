# Buy box: campaigns, market breaks, market EMI, not sold here (25 Dec, late)

Branch rust-move only. Nothing live: the plain path is still behind `STOREFRONT_PLAIN_MORE=1`, and
Rust serves no pages.

## What changed

- **Pre-order campaigns** are drawn plain on both sides. Before, they were handed back as
  `main-product:preorder-campaign`.
  - Next reads the campaign from `ProductDetail.preorder`.
  - Rust reads the `preorder_campaign` row (`Campaign` in `main_product/load.rs`): `campaignBase`,
    `preorderUnitPrice`, `campaignNoteSource` and `campaignColours`.
  - The badge, the "Pre-order price" line and the button / badge colours carry React's Tailwind
    classes (`bg-(--preorder-button-bg)` …). Their rules are in `MAIN_PRODUCT_CSS`, inside
    `@layer utilities`.
- **Quantity breaks in a market** are drawn on both sides. Before, they were handed back as
  `main-product:market-breaks`.
  - The first state uses `formatPresentment`.
  - The island data carries `m` (currency, rate, adjustment, rounding, digits, locale). The
    island's `market()` converts with the same rule, and a vitest checks that it matches
    `formatPresentment`.
  - When the catalog fixes a price for one of the product's variants, the page still hands back,
    as `main-product:market-breaks-fixed`.
- **EMI in a rupee market at home, or on a product not sold here** is drawn. Before, it was
  handed back as `main-product:market-emi`.
  - React's `EmiOffers` uses the rupee price and rupee words everywhere, and the plain tiles
    already did the same.
  - Buy with EMI now says "Not available in your country" when the product is not sold here, as
    `emiBuyBlock` does.
- **Rust draws a product outside the market's catalog.** Before, it was handed back as
  `main-product:not-sold-here`. It is drawn without a Liquid `product` global, the same as Next.

## Still handed back to React

- `main-product:emi-offers`: the EMI app's Offers card. To draw it plain we need:
  - `productEmiDeals` on Rust: `dealDiscountsFor`, the shipping hint, bank offers;
  - the offers line, the sheet's Offers tab and Copy code.
- `main-product:emi-razorpay-widget`: Razorpay with no bank list. To draw it plain we need:
  - the rows for Razorpay without banks;
  - an island that loads Razorpay's Affordability widget script.
- `main-product:market-breaks-fixed`: see above.

## Checks

- whole.py `--products --emi-net`: 59/59 equal (61 cases). The JPY case was first compared with
  the wrong country header; after fixing that, it was re-run alone and is equal.
- whole.py pages: 38/38 equal.
- cargo test `main_product`: 22 passed (new: `campaign_terms`, `market_data`).
- vitest `plain-html/main-product`: 7 passed (new: island `market()` against `formatPresentment`,
  breaks first state in a market).
- storefront type check: clean.
