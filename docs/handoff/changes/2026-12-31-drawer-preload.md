# Cart drawer warmed ahead + Rust product page opens it at the press (31 Dec)

Branch `feat/drawer-preload` (from `origin/dev` dea804743, after
[the instant cart drawer](2026-12-31-instant-cart-drawer.md)). Local test findings:

1. On a page with no React (Next's plain HTML pages, every page Rust draws) the drawer's frame
   (`/cart/drawer-frame` → `/-d/<storeId>`) was built only at the first press, so the first add
   on a fresh page opened the drawer after ~1.4 s.
2. The Rust product page opened the drawer on `commerce:cart-added` (~290 ms), not at the press.

## Before / after

| | Before | After |
| --- | --- | --- |
| Frame on a page with a drawer (`cartFrame: true`) | built at the first press of a button or the cart link | also built ahead: after `load`, in an idle callback (`timeout` 3 s; 1.5 s `setTimeout` where there is none, Safari), hidden (`visibility:hidden`, `tabindex=-1`) |
| When it is not warmed | | Save-Data on, or a `2g` / `slow-2g` link (`navigator.connection`); a page with nothing to add (`ADD_TO_CART_SELECTOR`: an imported theme's `/cart/add` form, Blocks buy buttons, a card Quick add, `button[name=add]`); a tab in the background waits until it is shown. The press still builds it, as before |
| What warming does | | the frame page draws the drawer closed: `requestCartDrawer` (cached config reads, the A/B arm), no cart read, no `drawer_open` / `upsell_view` beacon, nothing posted to the frame until an add or a cart-link click |
| Rust product page, Add to cart (full and compact buttons) | drawer opened on `cart-added` | `commerce:cart-adding` at the press with the line, before the request; a refusal sends `commerce:cart-add-failed` (drawer drops the line, or closes if it holds nothing else) |
| Variant name in the drawer's early line on frame pages | dropped by the loader (always null) | passed through (`variantTitle` in the `adding` message) |

Unchanged: the 6 s "frame never answered" fallback, the drawer's 4 s read timeout, refused-add
rollback, stats by `sendBeacon` to `/api/cart-seen`.

## The Rust product page's line

`product_script.rs` `adding(n, breaks)`, as React's `addingLine`:
- title, handle: new data keys `D.t`, `D.h`; variant name: each variant's `n` (only when the
  product has several variants). The picker's markup differs per look (soft, buttons, dropdown,
  swatches; sold-out suffixes), so the names come from the script's data, not the markup.
- picture: the picked slide's `img` (`.product-gallery__slide.is-active`, or the swipe row's
  current slide), else the gallery's or section's first picture; read from the page.
- price: the page's `.price__current` text (outside `.payment-signals`) for one item; a picked
  quantity break's count and total from its button ("Add N to cart · total"); for more than one
  item without a break the price is left empty until the cart answers (the page shows only the
  unit price, and paise on a market page would be in the wrong currency).

## Files

- storefront: `lib/cart-frame.ts` (warming, `ADD_TO_CART_SELECTOR`, `variantTitle` in the
  message), `components/cart/cart-frame.tsx`, tests `lib/cart-frame.test.ts`,
  `components/cart/cart-frame.test.ts`.
- storefront-rs: `generated/shim.js` (the loader part regenerated from `CART_FRAME_LOADER`: the
  old loader text, produced from the previous `cart-frame.ts`, replaced by the new one, exactly
  once; `gen_static.ts` was not run as a whole), `blocks/product_script.rs`,
  `blocks/product_tests.rs` (`add_to_cart_announces_the_line_at_the_press`).

## Cost to keep in mind

Every view of a no-React page with something to add and a live drawer now requests the frame
page from Next once (before: only pages where the shopper pressed something). It reads only
cached store config, but it is a Next render per such page view; crawlers that run scripts will
fetch it too (the frame page is `noindex`).

## Not covered

- React pages (Next with our themes) are unchanged: their drawer is in the page already.
- Imported themes' own `/cart/add` forms (liquid shim), the chat card, Product offers and Liquid
  quantity breaks still open the drawer on `cart-added`.
