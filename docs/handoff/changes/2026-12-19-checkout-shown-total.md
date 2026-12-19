# Pay never charges more than checkout showed

A price, sale, fee or campaign that went up while checkout was open was charged without the shopper
seeing it: the page showed ₹9,000, Pay asked the gateway for ₹10,000. Proved with a failing test first.

- Checkout sends the total and the amount on the Pay button (`shownTotal`). `placeOrder` compares
  them in a new step, `checkShownTotal` (`packages/core/src/order/shown-total.ts`), after gift cards
  and store credit and before the payment is recorded. Higher: `TotalWentUp`, the transaction rolls
  back (order, number, stock, discount use, gift card, store credit), the gateway is never called.
- The shopper sees "The total changed to ₹10,000. Please check it and pay again." in checkout's error
  box (Hindi too) and the page reads prices, shipping and gift card balances again. "The amount to
  pay now changed to ..." when only a deposit or a tender moved.
- Lower is charged as before. No figures sent (an older open page): as before. The figures are only
  compared; nothing is priced from them.
- The new total named in the message counts as shown, so the next Pay always goes through, even where
  the summary cannot work it out itself.
- Abroad: compared in the market's currency for ways to pay that charge it, allowing one cent for
  the day's rate; in rupees for ways to pay that charge rupees.
- The checkout summary now judges automatic offers with the contact already saved on the cart, so a
  "first order only" offer this shopper cannot have leaves the summary before Pay.
- "Yes, order again" pays with the way to pay on screen (it could send one checkout had moved off).
- `CheckoutForm` moved from `cart-actions.ts` to `checkout-order.ts` (file size). No migration.
- Not compared: paying an order that already exists (thank-you page, pay links, "Choose another
  payment method"). Its amount is fixed and on that page.
