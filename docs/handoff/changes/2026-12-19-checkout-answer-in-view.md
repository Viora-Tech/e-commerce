# The shop's answer to Pay is scrolled into view

On a phone, Pay sits in the bottom bar while "You ordered this ... Order again?" and refusals are
drawn under the payment methods. Pressing Place order looked like it did nothing. This was also so
in main (13dbf0562).

- `lib/checkout-scroll.ts` `showAnswer`: scrolls to the sold-out card, the error line or the
  "Order again?" box when it is off screen or behind the bottom bar. Focus is not moved.
- `lib/use-answer-in-view.ts`: runs it for each new answer. The "Order again?" box is now an alert,
  so screen readers hear it.
- No migration. Tried on localhost at 390 wide with Buy it now: question shown, order placed.
- `data/checkout-repeat.ts`: the question now says "about 4 hours ago" (or days) from one hour on,
  not "227 minutes ago".
