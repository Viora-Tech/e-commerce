# Cart drawer: four new upsell settings (31 Dec 2026)

Branch `feat/cart-upsell-ideas`. Four new settings in the Cart drawer & upsells editor. Every one
is **off** by default, so no live drawer changes until the merchant turns one on and publishes.
No migration: the settings live in the drawer's saved JSON.

## 1. Suggest items that unlock the next reward

- Where: editor, **Upsells**, switch "Suggest items that unlock the next reward", then the
  heading words. Setting `upsells.closeGap` and `upsells.gapTitle`.
- What the shopper sees: while the cart has not reached the next reward on an amount goal (for
  example free shipping at ₹999 and the cart is at ₹600), the suggestions show items in stock
  whose price covers the ₹399 left first, the nearest price first, under the heading
  "Add ₹399 more for Free shipping". Once every reward is reached, the usual heading and order.
- Needs the Tiered rewards section on. Quantity goals are left as before. Pre-orders are never
  moved up (they ship later).
- Code: `packages/core/src/cart-upsell/upsell-gap.ts` (reads up to 12 candidates, reorders, cuts
  to the merchant's limit); used in `view.ts` and the editor preview (`drawer-data.ts`).

## 2. Add the free gift by itself

- Where: editor, **Tiered rewards**, switch "Add the free gift by itself" (shown once a gift
  tier exists). Setting `rewards.autoGift`.
- What the shopper sees: when the cart reaches a gift tier, the gift appears in the cart with
  its price struck out, "Free" and a "Free gift" tag, and an option picker when the gift has
  several variants. If the cart drops below the tier, the gift comes out again. If the shopper
  removes the gift, it is not added again in that browser session; a gift the shopper added
  themselves is never removed.
- The ₹0 comes from the tier's own automatic discount written on Publish (nothing new at
  checkout). The drawer does the adding and removing when it reads the cart (open, or after a
  change in the drawer); a session cookie `cu_gift` remembers which gift it put in and which
  the shopper took out.
- Code: `packages/core/src/cart-upsell/auto-gift.ts`, `apps/storefront/src/lib/cart-upsell-gift.ts`.
- Not covered: a quantity change on the cart page (not the drawer) does not remove the gift until
  the drawer is next opened; below the tier, checkout then charges for it like any item.

## 3. Show the delivery date

- Where: editor, **Checkout button**, switch "Show the delivery date", then the words (default
  "Get it by {date}"). Setting `delivery.enabled` and `delivery.text`.
- What the shopper sees: a line above Checkout, "Get it by Fri, 3 Jan", the latest day of the
  store's delivery estimate.
- Where the date comes from: the store's dispatch days, cut-off and transit days (the same
  calculation as the product page's delivery check). For a signed-in shopper with a default
  Indian address, the courier's answer for that PIN code is used only when it is already cached;
  the drawer **never calls a courier** (`estimateForPincode` got a `cachedOnly` option).
- Hidden when the cart has a pre-order, nothing to ship, the shopper's saved PIN code is not
  served, or the page is a market abroad. The editor preview shows a sample date four days out.
- Code: `apps/storefront/src/lib/cart-upsell-delivery.ts`,
  `packages/blocks/src/components/cart-upsell/cart-drawer-delivery.tsx`.

## 4. Discount on suggested products (automatic mode)

- Where: editor, **Upsells**, in automatic mode, "Discount on suggested products": none, percent
  or amount off. Setting `upsells.autoDiscount` (the discount id `autoDiscountId` is the
  server's). Manual mode keeps its own discount as before.
- What the shopper sees: suggested cards the discount covers say "Add for ₹X less" under the
  price. At checkout the product costs ₹X less when bought with something else.
- How: on Publish the app writes one owned automatic "buy X get Y" discount (like the manual
  upsell discount) over the products automatic mode suggests from the merchant's own choices:
  product picks (Search & discovery), approved AI picks, and the suggestion rules' collections.
  Active products only, never the Never suggest list, at most 500. The "same collection" fallback
  is not covered (it would discount nearly the whole catalogue), so those cards show no offer.
- The products are read at Publish: after changing picks or rules, publish again (the editor
  says so under the field). The amount on the card is worked out from the stored discount with
  checkout's own rounding (percent rounds to the rupee).
- Version B of an A/B test and "end test, keep B" carry Version A's discount, like the manual one.
- Code: `packages/core/src/cart-upsell/auto-upsell-offer.ts`, `auto-upsell-targets.ts`,
  `service.ts` (Publish), `view.ts` (cards).

## Checks run

- Narrow vitest in wt-spa: all of `packages/core/src/cart-upsell` (incl. the four new test files),
  storefront `cart-upsell-drawer.test.ts` and `checkout-action-total.test.ts`, admin
  `i18n.test.ts`. All pass.
- TypeScript 7 (`tsc --noEmit`) on core, blocks, storefront and admin: no new errors (core's two
  errors in `payments/market-currency-payment.test.ts` were there before).
- `lint:shadcn`: 0 errors.

## Not checked

- Nothing was run in a browser or against a real cart/database: the gift add/remove, the
  delivery line and the Publish of the automatic discount are covered by unit tests of the pure
  parts only. Check on localhost with each switch on before release.
- The Rust drawer (other branch) does not know these settings yet.
