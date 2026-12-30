# Rust storefront: Blocks cart with lines, PIN code answer, deal cards abroad (30 Dec 2026)

Branch `storefront-rs-handbacks-2` (from dev 18035361f). Not released. Three commits, each on
its own.

## What changed

- **Blocks theme cart page with lines** (`apps/storefront-rs/src/pages/render/blocks/cart.rs`,
  script `cart_script.js`). The cart template's blocks (title, lines, note, summary, checkout
  button, free shipping bar) are drawn by Rust over the same cart loader the Liquid cart page
  uses (`own::cart::load`, now with a `blocks` switch). 192 React cases are byte-equal (8 carts
  × the Waimers cart template and each block alone). The script posts to the same
  `/theme-actions/cart-quantity`, `discount-apply`, `discount-remove` routes as the Liquid one.
  Still hands back (`blocks:cart:<why>`): `emi` (only where a Cart summary block shows EMI and
  the EMI app could show a line; Waimers' template does, so Waimers' cart still goes to Next),
  `preorder`, `reprice`, `discount`, `market`/`abroad`; `blocks:cart-view` for `?view=`.
- **PIN code check answered by Rust** (`apps/storefront-rs/src/actions/delivery_estimate.rs`,
  `POST /rs/actions/theme/delivery`). Same answer as `estimateDeliveryAction`: same Redis rate
  limit key (30 a minute per store and IP), the primary domestic courier from checkout's
  already-ported adapters, its answer cached a day under Next's own key, and the dispatch
  calendar (`dates::estimate_full`, new). Next's `/theme-actions/island-delivery` asks Rust
  first only while `STOREFRONT_RS_ACTIONS` names `delivery` (off unless that is set).
  Hands back (501 + `x-rs-fallback`): a courier or adapter branch not ported, India Post
  switched on, no Redis, a Redis error on the rate limit, a calendar that gives no date.
  A courier error answers with the store's transit days (`fallback: true`, "policy"), as Next.
- **Quantity breaks cards in a market** (`blocks/product_breaks.rs`). The cards and their
  script now convert prices like React (`useFormatPaise` / `useFormatCart`, fixed catalog
  prices included). 70 React cases are byte-equal (17 deals × AED, KWD, JPY, USD, AED with a
  fixed price), both the server draw and the script's first redraw. `breaks-market` now only
  fires for a currency with no known locale.

## Not done / not checked

- `blocks:market-currency` and Liquid themes in a subfolder market: not started.
- No browser click-through of the new scripts (cart steppers, deal cards abroad).
- No real courier was called; the delivery action was tested with unit tests and the built-in
  demo courier only. No whole-page parity run on a database.
- To turn the PIN code answer on: add `delivery` to `STOREFRONT_RS_ACTIONS` (e.g. `cart,delivery`).
