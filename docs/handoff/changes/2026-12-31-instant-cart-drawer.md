# Instant cart drawer (31 Dec)

Branch `feat/instant-cart-drawer` (from `origin/dev` 654d7c3e0). Owner: "a cart drawer should come
asap, then directly show the product that is added, and ask the server for the rest while showing
skeleton placeholders".

## Before / after

| Step | Before | After |
| --- | --- | --- |
| Press Add to cart (Next product page, Blocks card Quick add, Rust card Quick add) | nothing until the add answered (~333 ms) | drawer opens in the same task (test: under 100 ms, no request) with the added line (picture, title, option, price, quantity) |
| Rest of the drawer | "Loading your cart" text | skeletons the size of the rewards bar, two upsell cards and the footer (code link, Checkout) |
| Contents read | queued behind the `drawer_open` stats server action (~500 ms) | sent right after the add answers; stats go by `navigator.sendBeacon` to `/api/cart-seen`, never through Next's action queue |
| Answer lands | whole drawer drawn | skeletons replaced; the added line is the same DOM element (keyed by variant), no flicker; a part the answer lacks (no upsells, no rewards) just goes |
| Read fails or takes over 4 s | "Your cart could not load" | the line(s) stay, skeletons go, Checkout (`/checkout`) and View cart (`/cart`) show; a late answer still fills in |
| Add refused | drawer never opened | line taken out; if the cart holds nothing else the drawer closes (the page button says why, as before); otherwise the reason shows above the lines |
| No Cart & upsell drawer / Open on add off | unchanged | unchanged (the `adding` event is ignored) |

## Events

`@commerce/blocks` `store-actions.ts`: `commerce:cart-adding` (`CartAddingDetail`: variantId, title,
variantTitle, imageUrl, handle, quantity, linePaise or priceText), `commerce:cart-add-failed`
(`{variantId, error}`), then the existing `commerce:cart-added`. Fired by `BlocksPdpBuy`,
`ProductBuyButtons` (the `full` buy block) and `BlocksCardQuickAdd` (`cart-adding.ts` builds the
product page line). Rust `card_script.rs` reads the line from the card's own markup (title link,
first picture, `.price__current` text), so `card.rs` markup is unchanged and no parity data moved.
The cart frame loader (`lib/cart-frame.ts`, copied into `generated/shim.js`) passes `adding` and
`failed` to the frame; `cart-frame.tsx` turns them back into the events.

## Files

- blocks: `store-actions.ts`, `index.ts`, `cart-adding.ts`, `blocks-pdp-buy.tsx`,
  `product-buy-buttons.tsx`, `blocks-card-quick-add.tsx`, cart-upsell `cart-drawer-view.tsx`,
  `cart-drawer-lines.tsx` (new), `cart-drawer-pending.tsx` (new), `cart-drawer-line.tsx`
  (`priceText`), `cart-upsell-types.ts`, `drawer-rules.ts` (`withAddingLines`, `lineKeys`).
- storefront: `cart-upsell-drawer.tsx`, `cart-frame.tsx`, `lib/cart-frame.ts`, `lib/cart-seen.ts`
  (new), `app/api/cart-seen/route.ts` (new).
- storefront-rs: `card_script.rs`, `generated/shim.js` (same text as the TS loader; rerun
  `gen_static.ts` to confirm on a machine with deps).

## Not covered

- Rust product page (`product_script.rs`), imported themes' `/cart/add` (liquid shim), chat card,
  Product offers, Liquid quantity breaks still open the drawer on `cart-added` (as before, but
  without the stats wait).
- The contents read still starts only after the add answers (on Next both are server actions,
  run one at a time; reading earlier would show the cart without the new line).
