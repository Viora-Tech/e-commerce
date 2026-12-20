# Back to checkout after a payment that did not go through (20 Dec 2026)

A shopper who came back from Snapmint unpaid landed on "Complete your payment", whose only button
led to Snapmint again: an endless loop (the way out was hidden for orders with a payment fee). Now
any unpaid return goes back to checkout, on the payment step, which says what happened.

## What the shopper sees

- A note over the steps: which gateway, why (declined, timed out, not completed, still being
  checked), what happens to money already taken, and a WhatsApp link when the shop has a number.
- Their details, address and delivery are still there; a guest is not asked to sign in again.
- After a failed Snapmint another gateway is picked. Checkout never moves anyone to EMI, cash or a
  bank transfer by itself while a gateway is on offer.
- Paying another way uses the same order and number; the old way's fee goes.
- Closing Razorpay's or Cashfree's window leads to the same place. The pay page also has "Choose
  another way to pay", since a window that closes on its own error tells us nothing.
- A gateway that signed "paid" but has not confirmed it yet: "Confirming your payment", not checkout.
- "Secured by" names the gateway picked. The pay page shows `#D1`, not `#-1`.

## How it works

- `GET /checkout/back/<number>` (signed token or the order's owner, rate limited) calls
  `leaveUnpaidPayment` (`core/payments/return-unpaid.ts`). It asks every gateway first: paid is
  recorded and goes to the order page; no answer changes nothing.
- Only an attempt marked this way (`payment.error`, `returned-unpaid.ts`) lets the cart check out
  again, so a double press of Pay still makes one payment.
- The cart opens at `/checkout/now` with the Buy it now cookie: a newer basket is not touched.
- Money that arrives late on a left attempt still pays the order when the amount is the same;
  otherwise it is flagged for a refund with a timeline note.
- `order-token-swap.ts` now knows `D57` numbers: their `?t=` used to stay in the address bar.

## Known limits

- "Back to cart" shows an empty cart when the order came from the shopper's own cart.
- Orders without a cart (staff drafts) keep the old "Choose another payment method" button.
