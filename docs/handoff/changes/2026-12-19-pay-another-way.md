# "Choose another payment method" when Snapmint does not go through (19 Dec 2026)

A shopper Snapmint refused could only retry Snapmint. The order page now offers another way.

- Shown on an unpaid order whose latest attempt is Snapmint's (failed, cancelled, or left waiting on
  Snapmint's page) when the store has another online gateway. Hidden when the total carries a fee or
  discount for Snapmint: the amount would be wrong elsewhere.
- `payAnotherWay` (`core/payments/pay-another-way.ts`) asks Snapmint first. Paid there: recorded,
  nothing new opened. No answer: nothing opened. Unpaid: its attempt is closed and one opens on the
  store's first other gateway, same order and amount, with a timeline note.
- Snapmint money arriving after the gateway was paid is flagged to refund, as any second payment.

Not seen in a browser or tried with the real gateways. No migration.
