# Checkout shows the pre-order deposit that is really charged

Checkout worked out the deposit without the product's pre-order campaign. A ₹10,000 product in a
campaign with a ₹2,000 deposit showed the full ₹10,000 as due today, while the order charged ₹2,000
and left ₹8,000 for later.

- `cartDepositLaterPaise` (`packages/core/src/preorder/cart-deposit.ts`) now gives the balance for
  later. It picks the campaign, the stock rule, the price and the deposit as `placeOrder` does.
  `cartDepositTerms` in the storefront calls it.
- It also fixes three smaller gaps: a line that sold out while in the cart, pre-order switched on
  after the line went in, and gift cards (never part paid).
- What is charged did not change. `cart-deposit.test.ts` opens checkout and places the same cart, and
  both balances must match. Change the rules in `place-order-load.ts` and this test must follow.
- No migration. Product page differences that remain: its deposit line is for one unit of the first
  variant on pre-order, and it does not check the campaign's market (pages are cached per store).
