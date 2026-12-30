# Rust storefront: EMI line in the Blocks cart, imported themes in subfolder markets (30 Dec 2026)

Branch `storefront-rs-emi-subfolder` (from dev bfb1c846a). Not released. Two commits for the
work, one for this note.

## What changed

- **EMI line in the Blocks cart summary** (`blocks/cart.rs`, `main_product/emi.rs`,
  `main_product/emi_plans.rs`, `own/cart.rs`). A Cart summary block with "Show EMI line" now
  draws "or ₹X/month with EMI · View plans" in Rust, the same bytes as React's
  `EmiOffersBlock layout="line"`. So Waimers' cart (its template shows the line) no longer goes
  back to Next for `blocks:cart:emi`.
  - The data is `emi::cart_config`: the same as Next's `storeKeptEmi` +
    `emiConfigWhere(…, 'cart')` (app installed and on, Cart switch on, a provider ready).
  - Snapmint's plans and Razorpay's banks are only what this Rust process already holds
    (`kept_snapmint_terms`, `kept_razorpay_banks`). Like Next, the cart never waits on a
    provider: a cold copy shows the estimate, and a read starts in the background for next time.
    Rust's product pages fill the same copies.
  - Tapping the line opens the sheet with the plain page's EMI sheet script (the same one the
    product page uses), without "Buy with EMI", as React's cart.
  - Still hands back: `blocks:cart:emi-staff` (Velocity on its Sandbox keys: React shows it
    to staff only) and `blocks:cart:emi` (EMI app settings in a shape Rust is unsure of).
  - The Liquid (imported theme) cart page still hands back `cart:emi` when the line could show.
- **Imported (Liquid) themes in a subfolder market** (`render/mod.rs`, `render/document.rs`).
  `/ae/...` pages of an imported theme are no longer handed back with `market`. As Next does:
  - every theme section's `href` and `action` moves under the prefix, as the last step
    (`finish` → `withMarketPrefix`; the layout's parts already did this);
  - our own sections keep their plain links and the `MarketLinks` script moves them in the
    browser (as on React's page);
  - the shim gets the market's prefix (cart redirects, `Shopify.routes.root`, section reloads);
  - every page's canonical (and `og:url`) moves under the prefix (`marketCanonical`), also
    for Blocks pages that missed it (home, pages, blogs, the collections list);
  - the empty cart's "Continue shopping" stays in the market.
  - A cart with lines in a subfolder market still hands back (`cart:market`).

## Checked

- Blocks cart parity (`tools/page_parity/gen_blocks_cart.tsx`): 633/633 React cases
  byte-equal. 441 are new EMI cases: 11 provider mixes (Snapmint plans / estimate / fee,
  Razorpay banks / no-cost months / estimate, Velocity, Velocity + Cashfree, Cashfree, all
  four) × 10 totals around every minimum and plan range (₹999 to ₹2.5 lakh) × the Waimers cart
  template and three single summaries (EMI on, EMI with UPI and code, EMI off), plus one with
  a discount. All plans are static test data; no provider was called.
- `withMarketPrefix` parity (`tools/page_parity/gen_market_links.ts`, new): 5,955 cases equal:
  1,157 real page HTMLs (all React parity files, Blocks fixtures, editor-bench Liquid sources)
  × 5 prefixes, compared by length + SHA-256; 100 crafted edge cases; 70 `marketHref` cases.
  Run it again whenever one of its corpus files is regenerated.
- `cargo test --bin storefront-rs`: 331 passed, 0 failed (5 ignored, as before).

## Not checked

- No whole-page run against Next for an imported theme in a subfolder market (needs Next,
  Rust and the local database up together; `market_pages.py` covers the Blocks theme only).
- No browser click on the cart's EMI line or its sheet.
- The Quantity breaks script on an imported theme's product page sends the shopper to `/cart`,
  not `/ae/cart`, after a buy (React's page may differ; not compared).

## Left as they were (not small)

- `blocks:cart:preorder`: needs the pre-order badge and note (campaign texts and the ship date
  in the shopper's language).
- `blocks:cart:reprice`: Next re-prices the cart (a write) while drawing the page.
- `blocks:cart:discount`: the discount view's own fallback cases, shared with checkout.
