# Rust storefront: cart page with lines, delivery date checker (30 Dec 2026)

Branch `storefront-rs-cart-page-delivery` (from dev 1249fbc51). Not released.

## What changed

- **Cart page with lines, Liquid themes** (`apps/storefront-rs/src/pages/render/own/cart.rs`).
  Rust now draws `MainCart` when the cookie's open cart has lines, byte-equal with React's
  `CartContentsView` (8/8 generated cases: tier breaks, gifts/add-ons, nudges, codes applied
  and refused, free shipping bar, UPI saving, order note, skipped re-order titles, Hindi note,
  money formats). The page is always `private, no-cache, no-store` and never kept by Rust.
  Steppers, Remove, the code field and the note are one script that posts to Next's new
  `/theme-actions/cart-quantity`, `discount-apply`, `discount-remove` (same-origin only;
  they call the same server actions as React's page) and reloads.
  Hands back to Next: `cart:emi` (EMI app could show its cart line: plans live in Next's
  memory), `cart:preorder`, `cart:reprice` (getCart would re-price and write), `cart:discount`
  (discount view fallback or error), `cart:market`, `cart:abroad`, `cart:settings`.
- Next: `cart-contents.tsx` split into data + `cart-contents-view.tsx` (pure view, same HTML).
- **Delivery date checker** (PIN code box) on the plain product page and Blocks
  `BlocksDeliveryEstimate` on a product page: drawn before a check, byte-equal (plain: same bytes
  as React's `DeliveryEstimateWidget`, checked in the generator; Blocks: 4 new cases in
  `sections_cases.json`, 171/171 equal). The answer still comes from Next's
  `/theme-actions/island-delivery` (`estimateDeliveryAction`). Next's plain product page draws
  it too now (`lib/plain-html/main-product/delivery.ts`), so the hand-back is gone on both sides.
- `deals::shipping_hint` takes a product or a cart (`HintFor`), with per-variant shipping profiles.
- `net_guard.rs`: in tests, any outgoing HTTP from couriers or EMI plans to a host that is not
  this machine panics.

## Left

- Blocks cart with lines still hands back (`blocks:cart-lines`).
- Delivery answer in Rust (phase 2); the Blocks checker shows the plain box's words after a
  check except "Checking"/"Check".
- Whole-page parity on a DB was not run (Docker was off); proof is generated-case parity.

## Checks on 30 Dec (after rebasing on dev 84892854c)

- Rust unit tests: 315 pass (cart with lines 8/8, delivery widget, Blocks sections 171/171).
- Storefront type check: one error, fixed (`orderNote={cartSettings.orderNote === true}` in
  `cart-contents.tsx`: the theme setting can be undefined; same HTML as before). Then clean.
- Storefront tests for plain HTML, theme actions and islands: 14 files, 107 pass. `lint:shadcn`,
  biome and `lint:components`: nothing on the changed files.
- **Line order:** core `getCart` had no ORDER BY (its joins could return lines in any order, and
  a quantity change could move a line) while Rust lists lines by id. `getCart` now orders by
  `cart_line.id` (time-ordered ids: the order added), so React and Rust show the same order.
  Core cart, quantity breaks and place-order tests: 25 files, 223 pass. placeOrder reads the
  cart with its own query and is not changed.
- **Not run:** whole-page parity on the local database (`page_parity/own_pages.py` needs a Next
  storefront on :3100 against the local `commerce` database) and a browser click-through of the
  cart script.
