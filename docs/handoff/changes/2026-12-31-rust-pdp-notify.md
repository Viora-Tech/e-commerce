# Rust product pages with Back in stock and Cart & upsell installed

Branch `feat/rust-pdp-notify` (from `origin/dev`), not pushed.

## Why

Every live Waimers product page went to Next with `x-rust-fallback: skip:main-product:notify`.
Rust's product loader (`storefront-rs` `main_product/load.rs`) sent back any product page while the
`back-in-stock` app was installed, and would have done the same for `cart-upsell`
(`APPS_NOT_YET`). Waimers' product page is the Blocks theme's (`BlocksMainProduct` with the full Buy
buttons inside the imported shell), so the form to port is the one React draws there:
`ProductBuyButtons` → `NotifyMeForm` (`apps/storefront/src/components/product/notify-me-*.tsx`).

## What changed

- `main_product/notify.rs` (new): `backInStockContext` in Rust. It reads `back_in_stock_settings`
  the way zod reads it: one bad field means all defaults, missing fields take their default. It
  then runs `campaignShowsOn` (all products, chosen products, or the product's collections) and
  `notifyWidgetOf`. It also writes the form as React's server render writes it: the pop-up's
  "Notify me when available" button and `<dialog>` (theme or custom colours), or the inline form.
- `Loaded.notify`: filled when the app is installed and its campaign covers the product.
- `APPS_NOT_YET` is gone:
  - Back in stock: the Blocks theme's full Buy buttons draw the form
    (`blocks/product_parts.rs::buy_buttons`, with the "Leave your details" words). The plain
    MainProduct box (an imported theme's own product page) still goes to Next while the campaign
    shows (`main-product:notify` in `render/mod.rs`), because that writer does not draw the form.
    The page also goes to Next when the form would need a field this port does not draw and some
    variant is sold out: the WhatsApp number (`main-product:notify-whatsapp`) or the newsletter
    tick box (`main-product:notify-newsletter`).
  - Cart & upsell: the page goes to Next only when a live drawer version (A or B) has product
    offers that name this product (`main-product:cart-offers`, read wide from
    `productOffersView`). The drawer itself already opens on Rust pages (`cartFrame`). The sticky
    button and preview link still go to Next as before.
  - The compact Buy buttons with `showNotify` still go to Next (`BlocksBuyButtons:notify`), as
    before.
- Page script (`blocks/product_script.rs`): the Notify me button opens its dialog. The dialog
  closes by its own button or Escape, not by a backdrop click, as in React. Submit checks the
  address with Essential's pattern and shows the campaign's email error. It then sends
  `POST /theme-actions/island-notify {variantId, email}` (Next's `notifyMeAction` through
  `lib/hono-island/actions.ts`, an existing route), shows "Sending…", then the thank-you lines or
  the generic or rate-limited error. Each sold-out variant's form comes with its buttons part, so a
  variant switch swaps it, as React's `key` resets it.

## Parity

- `testdata/product_notify_cases.json` comes from `tools/page_parity/gen_blocks_notify.tsx`. That
  is React's `renderToString` of the fixtures' Blocks tree with the storefront's real
  `NotifyMeForm`. It was run from a scratch copy that took React from an installed checkout's
  `packages/blocks/node_modules` through tsconfig `paths`.
- Covered cases: sold out with the default pop-up, the custom-colour pop-up (with `<` and `&` in
  the words), the inline form with no disclaimer and with one, and a multi-variant page with
  either look.
- Results:
  - Rust matches React byte for byte, apart from one thing: React adds its form-replay
    `<script>addEventListener("submit",…)` after the first function-action form, and Rust leaves
    it out. That script only hands an early submit to React during hydration. Rust pages have no
    React, and the page script handles submit instead.
  - The live Next page has the same script once.
  - The in-stock multi-variant page is identical with and without the app.
- A happy-dom click-through of the dumped page and script (`dump_notify_for_a_dom_check`,
  `NOTIFY_DOM_OUT=<dir>`) was run outside the repo and passed all steps:
  1. Pick the sold-out White: the form appears with the "This option is gone…" words.
  2. Open the dialog.
  3. Submit a bad address: the field shows its error and nothing is sent.
  4. Get a rate-limit answer: that error shows.
  5. Get a done answer: the thank-you lines show.
  6. Pick Black: the Add to cart buttons come back.
- Not run: `tools/page_parity/whole.py` and shadow runs (they need a local database and
  servers).

## To check after release

- `curl -sI https://www.waimers.in/products/<handle>`. `x-rust-fallback` should no longer say
  `main-product:notify`. If it gives another reason, that reason is the next item to port.
