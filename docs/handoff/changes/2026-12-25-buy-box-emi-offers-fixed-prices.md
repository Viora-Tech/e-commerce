# Buy box: EMI offers, fixed market prices, Razorpay widget (25 Dec, night)

Branch rust-move only. Nothing live: the plain path is still behind `STOREFRONT_PLAIN_MORE=1`, and
Rust serves no pages. Follows `2026-12-25-buy-box-handbacks-batch.md`.

## What changed

- **The EMI app's Offers card and tab** are drawn plain on both sides. Before:
  `main-product:emi-offers`.
  - Next keeps `productEmiDeals` in the EMI data (`deals`, after `d`).
  - Rust reads the same in `main_product/deals.rs`: picked codes, then automatic discounts, with
    `dealDiscountsFor`'s rules; the product's collections; the free-shipping hint from the
    zones (`productShippingHintFor`); none under the Delivery options app when an option is on.
    One shortcut: Rust does not run Zod on each delivery option (a row Zod would drop still
    counts as on).
  - The cards get the "N offers · save up to ₹X" line; the sheet title becomes "EMI & offers";
    the island draws the Plans / Offers tabs and the Offers list (Copy code copies, "Copied").
  - With a UPI offer the box drops its own "… with UPI" line, as React's `upiInOffers`.
- **Quantity breaks with a catalog's fixed prices** are drawn. Before:
  `main-product:market-breaks-fixed`.
  - Prices and "was" use `formatPresentmentCart` over the picks; "each" is dropped.
  - The island gets the product's fixed prices in `m.fixed` and sums them the same way.
  - Still handed back: fixed prices in a currency the page cannot word (shown in rupees).
- **Razorpay whose banks could not be read** is drawn. Before:
  `main-product:emi-razorpay-widget`.
  - Cards and rows use the estimated plans (as React's).
  - The sheet has the widget slot; the island loads the script from the data's `w` and lets it
    take the rows' place. `w` comes from `RAZORPAY_WIDGET_SRC` (unset: Razorpay's real script).
  - Tests use whole.py's fake (`/razorpay/affordability.js` on port 4697). The real script was
    never loaded.

## Checks

- whole.py `--products --emi-net`: 69/69 equal (6 new `emi offers:` cases, 2 new fixed-price
  market cases; the Razorpay widget case is now plain and equal).
- whole.py pages: 38/38 equal. Both runs restored the local DB exactly.
- Plain vs React server HTML of the EMI widget: the same for all 7 new or changed cases, after
  removing the plain page's `data-emi-*` hooks and React's `<!-- -->` markers.
- Browser: the Offers tab is the same HTML as React's; the fake Razorpay widget draws and takes
  the rows' place.
- cargo test `main_product`: 24 passed (new: `discounts_like_deal_discounts_for`,
  `free_shipping_thresholds`, fixed prices in `market_data`).
- vitest `plain-html/main-product`: 10 passed (new: `emi-deals.test.ts`, fixed-price cart sums).
- tsc storefront: clean. `lint:rust`: no storefront-rs hits.
