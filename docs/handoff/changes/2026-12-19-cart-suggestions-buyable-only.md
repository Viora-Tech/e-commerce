# Cart suggestions: only products that can be bought now (19 Dec 2026)

Owner's rule: never suggest an out of stock product; suggest what is in stock or open for pre-order.
On `dev`, not pushed, not live. No migration.

## The rule

`packages/core/src/cart/buyable.ts` (`buyState`, `buyStates`) answers "can one unit be bought now":
in stock, stock not tracked, or on pre-order with its limit not used up; with a price and past its
launch date. It calls the pre-order rules Add to cart uses (`resolvePreorderSettings`,
`campaignApplies`, `campaignLineIsPreorder`, `preorderUnitPrice`, `lineAvailable`) and adds none.
A variant made from other items needs nothing special: its stock rows mirror its parts (0290).

## What changed

- **Cart drawer** (with items, empty cart, beside the drawer; automatic and the merchant's own
  picks): shows in stock and pre-order products. Also left out: deleted variants, products not sold
  in the shopper's market, and products the mixed-cart rule would refuse in this cart.
- **Pre-order card**: a "Pre-order" chip, the campaign's price, and "Expected to ship <date>", or
  the shop's pre-order note when there is no date. A product with several options starts on one in
  stock. Add is the normal add to cart.
- **Filling**: sold out products no longer use up the list. Sources are read one at a time and
  products checked 24 at a time, at most 96 a cart (`fill-buyable.ts`). The usual cart needs one round.
- **Add-ons**: out of stock or pre-order extras are left out (they were shown greyed), unless the
  cart already holds one. The editor's preview follows the same rule.
- **Frequently bought together, quantity breaks, post-purchase offer**: in stock only, no
  pre-orders. Offer totals use the list price, not a campaign's; the post-purchase add goes through
  the order edit, which holds real stock.
- **AI candidates**: products that cannot be bought now are not sent; pre-order ones are marked
  "(pre-order)". A sold out product still gets picks for its own cart. Saved picks are kept, hidden
  while they cannot be bought, and come back with stock.

## Seen on the way, not changed

- The checkout summary's "pay later" line (`cartDepositTerms`, storefront `lib/preorder.ts`) ignores
  campaigns, so a deposit set on a campaign is charged by `placeOrder` but not shown there.
- A pre-order limit on a variant made from other items never fills up: its mirrored stock row
  always reads 0 reserved, which is what the cart and checkout count.
- The drawer ignores the refusal text Add returns, and its cart lines do not say "Pre-order" (the
  cart page does).

## Tests

- Run: `cart/buyable.test.ts`, `cart-upsell/fill-buyable.test.ts`, `rewards`, `suggestion-rules`,
  `offers` (core, without the database setup), `ai/test/cart-suggestions`, `blocks/test/cart-drawer-view`,
  storefront `editor-sample-cart`.
- **Not run** (need the test database, Docker was off): `cart-upsell/suggestions-buyable.test.ts`
  (new), `suggestions.test.ts`, `post-purchase.test.ts`, `cart/*.test.ts`, `preorder/campaigns.test.ts`
  (`checkMixedCart` was split in `cart-room.ts`). Run them before the release.
- Not looked at in a browser, and no AI run was made.
