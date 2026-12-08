# Buy it now checks out only that item (8 Dec 2026)

Owner-approved behaviour, like Shopify: "Buy it now" and both EMI "Buy with this plan" buttons
(card EMI via Razorpay/Cashfree, Snapmint) check out only the picked variant at the picked
quantity. The shopper's cart (`wc_cart`) is not touched while they check out, after they pay,
or after they leave. Add to cart, the cart, and Checkout work as before. No buttons, words or
looks changed.

## How it works

- `createBuyNowCart` (`packages/core/src/cart/buy-now.ts`) makes a new open cart with one line.
  It reads the shopper's own cart only to carry over pixel tracking, attribution, visitor,
  customer and country, so the order is credited the same way. Add to cart's refusals still
  apply: sold out, not sold in this market, cart limit, pre-order rules (#143; one line on its
  own is never a mixed cart).
- `buyNowAction` (`apps/storefront/src/lib/buy-now-actions.ts`) is a server action. It creates
  that cart and returns where checkout opens:
  - **Same origin:** the cart id goes in the `wc_buy_now` cookie with **Path `/checkout/now`**
    (plus the market-folder copy, e.g. `/ae/checkout/now`; `lib/buy-now-cookie.ts`). Checkout
    opens at `/checkout/now`, which is the same checkout page (`checkout/now/page.tsx`
    re-exports it). Because of the Path, the browser sends the cookie only to that page and the
    server actions it posts. Plain `/checkout`, the cart page and the drawer always use the real
    cart, so a Buy it now the shopper walked away from can never take over their next checkout.
  - **Branded checkout host:** the usual signed hand-off token (`checkoutHandoffTarget`, now with
    `buyNow`), naming the new cart.
- `checkoutCartId()` reads the Buy it now cart first, then the checkout session, then `wc_cart`.
  The checkout page does the same.
- After an order, `checkoutAction` clears `wc_cart` only when it is the cart that was checked
  out (`clearsOwnCart`), and it clears `wc_buy_now`.
- Blocks: new `BuyNow` type and `onBuyNow` prop on `ProductView` and `ProductBuyButtons`.
  `EmiBuy` now takes the pay choice and can return `{ href }`. ProductView keeps the picked
  quantity (`product-quantity.ts` caps it) so the EMI sheet buys the same number. Without
  `onBuyNow` (admin canvas), the old add-to-cart behaviour is kept.
- The Hono product island has the same action as `/theme-actions/island-buy-now`.

## Related fixes

- **Loyalty in checkout** (`checkout-loyalty.tsx`): rewards are now matched against the cart
  being checked out (passed in from the summary), not the `wc_cart` cookie. Apply now uses
  `applyDiscountAction` from the page, so the code lands on that cart. Before this, on the
  branded host and for Buy it now, it went to the wrong cart (26 Nov note).
- **Signing in from checkout** (OTP, quick sign-in, loyalty sign-in link) comes back to
  `/checkout/now` when it started there (`checkoutReturnPath`).
- **Abandoned-checkout recovery** (`checkout/recover/[token]`): if the shopper already has a
  different open cart with items in it, the recovered cart opens like Buy it now and their cart
  is left alone. Otherwise nothing changes.
- **Pixels:** InitiateCheckout stays `ic_<cartId>`, which is now the Buy it now cart's id.
  Checkout still syncs consent onto the cart being bought.

## Not covered

- The thank-you page's "Choose another way to pay" (only shown when the gateway refused the
  store's keys) links to `/checkout`. For a Buy it now order it goes to the shopper's cart, not
  the Buy it now one.
- `checkoutAction`'s account-required redirect still says `return_to=/checkout`. The contact
  step makes the shopper sign in first, so this is rarely reached.
- `/api/px` and `/api/px/me` still read `wc_cart`. The checkout contact and consent are synced
  onto the Buy it now cart by `checkoutAction` itself.

## Tests

- core: `src/cart/buy-now.test.ts` (new, database), `src/cart/cart.test.ts`.
- storefront: `buy-now-cookie.test.ts` (new), `checkout-handoff`, `checkout-context`,
  `checkout-otp`, `checkout-path`, `components/checkout`, `hono-island`.
- blocks: `product-buy-buttons`, `preorder-per-variant`, `emi-offers-view`, `product-card-emi`.
  `test/app-blocks.test.ts` fails on dev regardless of this change (`appId` added to the Add
  panel metadata).
