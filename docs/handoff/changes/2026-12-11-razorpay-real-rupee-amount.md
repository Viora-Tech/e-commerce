# Real rupee amount for payments in another currency (11 Dec 2026)

Order #2575 (Waimers, United Kingdom market): the shopper paid £122.99 by Razorpay. Our books
said ₹14,780 (India list prices), but Razorpay converted at its own rate to ₹14,446 and took its
fee on that (₹577.83 + ₹104 GST). Profit was ₹334 too high: the exchange difference never showed.

Not Razorpay-only: every store picks its own gateway, so this lives in the gateway adapter layer.

## What changed

- **Adapter interface** (`packages/payments` `PaymentCharges`): new optional `settledBasePaise`,
  the gateway's own converted amount in the store's base currency (rupee paise). Returned by the
  same `fetchCharges` the fee sync already calls, and by the capture webhook when it carries it.
  - Razorpay: `base_amount` when `currency` is not INR and `base_currency` is INR (or missing).
  - Cashfree: settlement `settlement_amount` + every charge taken off it, only when the payment
    currency is not INR, charges are in INR and the figure agrees with `payment_amount ×
    forex_conversion_rate` (either way round) to 10%. Cashfree's spec does not say which
    currency `settlement_amount` is in, so anything that does not fit is dropped (UNVERIFIED).
  - Snapmint takes rupees only; Decentro, PhonePe and the rest have no `fetchCharges`: none.
- **DB** `0293_payment_settled_base`: nullable `payment.settled_base_paise`; the
  `stores_with_unknown_payment_fees()` sweep also finds foreign-currency payments whose base is
  still null. Additive.
- **Fee sync / backfill** (core `payments/charges.ts`): asks again about a payment in another
  currency whose fee is known but base is not. This is the one-time backfill for old payments
  (#2575 included): the worker's regular 30-minute fee sync picks them up after deploy, 100 per
  store per run, 250 ms apart, each asked at most every 6 hours, last 90 days; once the base is
  stored it never asks again. No live DB edits needed. `bun run fees:backfill` does it at once.
  For a foreign payment the "paid above the attempt" fee split (merchantFee) is skipped: the gap
  is the exchange rate, not a shopper-borne fee. A base is never stored on a rupee payment.
- **Profit** (core `order/profit.ts`, PROFIT_FORMULA): new cost line `conversionPaise` = book
  figure − gateway's base (negative is a gain). Estimated fees are worked on the gateway's base
  when known, else the book figure, at the fee card's **international_card** row for any payment
  in another currency (that gateway's own card; the older shared table only for Razorpay/Cashfree
  stores with no card). No new hardcoded rate: the existing standard table still says 3%; the
  owner sets 4% (3% + 1% chargeback cover) on the live Razorpay card. Until the base is known
  the order is flagged `conversionEstimated` ("at least" profit). Profit reports put conversion
  in the Gateway fees column; product payback and profit by product share it like other costs.
  Settings › Costs for profit "real fee" averages divide by the gateway's base when known.
- **Admin**
  - Order header: chip "<market> market" (non-primary market) and "· Paid £122.99".
  - Payment card, under the bill: "Paid £122.99" and "₹13,764.17 from Razorpay (₹14,446 − fee
    ₹577.83 − GST ₹104)", or "≈ ₹… estimated from …" (hover explains) until the gateway reports.
    Gateway name comes from the payment's provider. Figures from `paymentReceived` (core), sent
    by `orders.get` as `payments[].received`, plus `marketName`.
  - Profit card: "Currency conversion" row and a note while it is estimated.
  - Orders list Total: shopper's currency, rupee figure small beneath.
  - GST invoices and analytics are unchanged (rupees).

## Order #2575 after deploy

Before the first sync: Payment card "Paid £122.99 / ≈ ₹14,098.17 estimated from Razorpay
(₹14,780 − fee ₹577.83 − GST ₹104)". Within about 30 minutes of the worker starting:
"₹13,764.17 from Razorpay (₹14,446 − fee ₹577.83 − GST ₹104)"; profit card "Currency conversion
−₹334", profit ₹334 lower than before.

## Open

- A refunded foreign payment still counts its whole exchange difference.
- Cashfree's figure is guarded, not confirmed against a real international settlement.
- The sweep function still lists razorpay/razorpay_upi/cashfree; a new gateway with
  `fetchCharges` needs adding there.
