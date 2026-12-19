# An item that sells out during checkout is named when Pay is pressed

The sold-out card in checkout showed only when the page loaded again. When stock ran out (or a
pre-order campaign was paused) after the page opened, `placeOrder` threw `OutOfStock`,
`checkoutAction` did not handle it, and the shopper got "Checkout hit a snag".

- `lib/checkout-sold-out-result.ts`: the answer for `OutOfStock`, naming the item, or how many are
  left when there are fewer than ordered. An item inside a set gets a general message.
- `lib/checkout-sold-out.ts`: which lines the sold-out card shows. A pre-order line counts only when
  Pay was stopped on it. The message goes once the item is removed.
- No order is written and nothing is charged, as before. `PreorderLimitReached` keeps its own message.
- Words: `data/checkout-sold-out.ts`, Hindi in `data/hi/`. No migration.
- Tried on localhost with cash on delivery: campaign paused at the payment step, Place order, card
  shown, item removed. Not tried: a cart with more units than are left.

Admin: `SaveErrorAlert` scrolls itself into view. Save floats at the foot of the page, so on long
forms (a pre-order campaign) the reason a save failed was off screen.
