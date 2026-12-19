# The cart shows the pre-order campaign price that is really charged

`repriceCartLines` left out every line added under a pre-order campaign. Pause the campaign, change
its discount, move it to another market or take the product out while the item sits in a cart, and
the cart and checkout kept the old price while `placeOrder` charged today's. A ₹10,000 keyboard at
10% off showed ₹9,000 and the gateway asked for ₹10,000 after a pause. It could also show too much:
a line that sold out in the cart showed ₹10,000 and was charged ₹9,000.

- `preorder/cart-line-terms.ts` is now the one place that says how a cart line sells under its
  campaign (which campaign, pre-order or stock, unit price). The rules moved out of
  `place-order-load.ts` unchanged. `placeOrder`, `repriceCartLines` and `cartDepositLaterPaise` use it.
- A price that went up shows the note the cart already has ("The price of this item has changed
  since you added it"); one that went down changes quietly. No new UI.
- The unit price charged does not change. A percentage coupon or automatic discount does: it was
  taken off the old line price while the order used the new one, and is now taken off the new one.
- A campaign that ended still never charges less than the price the line was added at, even when the
  list price has dropped below it (as before; the cart now shows that same price).
- Paused with no stock: the line stays in the cart at the list price and checkout refuses it as out
  of stock, as for any sold-out item.
- Tests: `cart/reprice-campaign.test.ts` opens checkout, places the same cart, and compares the total
  and the payment amount. No migration.
