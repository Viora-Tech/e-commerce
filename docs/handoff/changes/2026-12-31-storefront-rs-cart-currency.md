# Rust storefront: carts in a market with its own currency (31 Dec 2026)

Branch `storefront-rs-cart-currency` (from dev 57025fe2b). Not released, not pushed.

## What changed

- The last cart hand-back is gone for real shops: a market that prices in its own currency
  (`/ae` in dirhams, `/us` in dollars, or rupees with a price adjustment) no longer sends the
  cart page back to Next (`cart:market`, `blocks:cart:market`). Both carts (the Liquid cart page
  and the Blocks cart) now draw every amount the way React does there:
  - one-unit and single amounts (discount row, UPI price and saving, free shipping hint, a
    break's "Save ...", the nudge, a gift's or add-on's struck price): `formatPresentment`;
  - a line's total: `formatPresentmentLine` (a catalog's fixed unit price × quantity);
  - subtotal, total and the phone bar's total, and a break line's new price:
    `formatPresentmentCart` (with fixed prices the sums follow the lines, never below zero).
- One helper does this for both pages: `own::cart::Money` (`apps/storefront-rs/src/pages/render/own/cart.rs`).
  The load now gets the page's `MarketPricing` (the one Rust already reads for the rest of the
  page) and keeps it on `CartPage.pricing`.
- What does not change in a market: the EMI line stays in rupees (React's `formatRupees`), and
  UPI, EMI, the free shipping hint and the tax note still follow "abroad or not", as before.
- `cart:market` still exists, but only for a currency the money writer cannot word as Node does.
  Today every currency in @commerce/money has a style, so it should not happen.

## Checked

- Liquid cart cases (`tools/page_parity/gen_cart_page.tsx`): 264/264 byte-equal (101 old + 163
  market cases).
- Blocks cart cases (`gen_blocks_cart.tsx`): 897/897 byte-equal (729 old + 168 market cases).
- Market cases use 13 pricings: AED, USD with x99 and +5%, JPY whole and x99, KWD (3 decimals,
  −1.5%), BHD x99, EUR whole −2.5%, CHF (`'` grouping), ZAR (comma decimals, +12%), GBP with a
  catalog fixed price (and compare-at hidden), USD with fixed prices on a gift, an add-on and a
  pre-order line, rupees +10%, and an unknown code (shows rupees). Plus a cart where fixed prices
  pull the total below zero (shows 0), and EMI carts in a market (line stays in rupees).
- Market-links digests regenerated (both cart corpora are in its corpus).
- `cargo test --bin storefront-rs`: 344 passed, 0 failed, 6 ignored.

## Not checked

- No whole-page run against Next on a database, no Rust server started, no browser look.
- The TypeScript generators were run with bun but not type-checked (no `tsc` run on them).
- The market pricing read itself (`market_pricing_for`) was not re-checked here; it is the same
  one the product and collection pages already use.
