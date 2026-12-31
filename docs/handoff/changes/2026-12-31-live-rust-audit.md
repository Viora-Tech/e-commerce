# Live Rust pages audit (31 Dec)

Branch `fix/card-strip-scrub` (from `origin/dev`). I went through the live Waimers shop
(www.waimers.in) the way a shopper would, on desktop and at phone width (a 25rem frame), the day
collection pages moved to Rust.

## What is drawn by Rust on live today

Read from the response headers:

- **Collection pages** (`/collections/*`): Rust (`x-storefront-render: rust`).
- **Product pages**: Next. Rust hands them back with `x-rust-fallback: skip:main-product:notify`,
  because the Back in stock app is installed (`APPS_NOT_YET` in
  `apps/storefront-rs/src/pages/render/main_product/load.rs`). This happens on every product page,
  in stock or not. `cart-upsell` would hand them back in the same way.
- **Home, search, cart, checkout, content pages**: Next (home: `x-plain-skip-reason: own-section`,
  not forwarded to Rust).

## Fixed

- **Card pictures on collection pages never slid through the product's other pictures.** The
  live collection template has Card image set to Scrub with the "strip" look and 4 pictures, so
  every card shows the dark pill with dots. On the React page, moving the pointer across the
  picture slides to the next picture and widens its dot. On the Rust page nothing happened,
  because `card_image` in `blocks/card.rs` draws only the cover frame (the same as React's first
  render, so the markup matches byte for byte) and no script ever added the handlers or the other
  pictures. New `blocks/card_strip.rs` adds that script, with the other pictures in its data,
  keyed by the product link. `blocks/mod.rs` adds it to the page when a tree has
  `"scrubLook":"strip"`. The card markup is unchanged, so the parity testdata stays as it is.
  `card.rs` only gets `strip::DOT_ON` (React's `STRIP.dotOn`) and makes `picture` visible to the
  module. I did not touch `card_quick_add`.

## Not changed (open)

- The Scrub "dots" look (`scrubLook: "dots"`) has the same gap: its dots show, but moving the
  pointer does not change the picture. Waimers does not use that look.
- The cart icon on Rust pages goes to `/cart`. On Next pages it opens the drawer. This is
  covered by `feat/rust-cart-drawer-motion`.
- On Rust collection pages only, Meta Pixel logs "Invalid parameter format for currency" now and
  then (Next pages log only "Duplicate Pixel ID"). I did not find the cause.
  `window.Shopify.currency.active` is `"INR"`, no `commerce:track` event fires there, and the
  page has no price microdata.

## Tests

- `cargo test --bin storefront-rs`: `test result: ok. 355 passed; 0 failed; 6 ignored`. That
  includes 3 new tests in `card_strip.rs` and the unchanged byte-equal card parity tests.
  `cargo clippy --bin storefront-rs` gives no warnings in the changed files.
- I also checked the script's behaviour on the live collection page by injecting the same
  function with stand-in pictures: moving the pointer across the card stepped through the frames,
  and leaving went back to the cover.
- I have not checked the script in a browser against a local Rust server (no dev servers on
  this run). After deploy: on a collection page, move the pointer across a card picture. The next
  picture should slide in and its dot should widen.
