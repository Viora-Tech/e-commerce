# Shoppers abroad pay in their market currency (Razorpay, bank transfer abroad)

Committed straight to `dev` (owner decisions, 2 Dec 2026). No migration: `order.presentment_*`,
`order_line.presentment_unit_price_minor`, `payment.currency` / `amount_minor` and
`refund.currency` / `amount_minor` already existed and are now filled.

## What changed

1. **Charged in the market currency.** `placeOrder` (`order/place-order-create.ts`) prices the order
   in the checkout page's market (`PlaceOrderInput.marketId`, from `requestMarketId()` in
   `checkoutAction`; else the cart's) and records the presentment figures
   (`markets/order-presentment.ts`, the same sums as the checkout summary, catalog fixed prices
   included). Money stays in paise. `startPaymentAttempt` → `claimAttempt` (`payments/attempts.ts`)
   asks a provider with `chargesPresentment` (Razorpay card checkout, the manual provider) for
   `CreatePaymentInput.presentment` = the order's dollar total (a part, such as a deposit, in
   proportion) and writes `payment.currency` / `amount_minor`. Helpers:
   `payments/presentment-charge.ts`. Two-decimal currencies only (USD, GBP, EUR, AED, CAD, AUD…);
   KWD/OMR/BHD/JPY still pay rupees because Razorpay's docs disagree on 3-decimal amounts.
   - Capture check: `applyPaymentStatus` compares the gateway amount in the payment's currency
     (`gatewayAmountShort`); a rupee report on a dollar attempt is refused as underpaid. Razorpay
     webhooks now carry `currency`.
   - Manual capture (`order/capture.ts`) and refunds (`order/refund.ts`) pass the dollar amount;
     part refunds are the difference of running totals so they add up to exactly the dollars
     charged. Refund rows record `currency` / `amount_minor`. A dashboard refund webhook in cents is
     booked as rupees at the payment's rate (`refund-webhook.ts`). The compensating refund in
     `attempt-refund.ts` refunds in dollars too.
   - Razorpay (`packages/payments-razorpay/src/razorpay.ts`): order, Checkout options, capture and
     refund in the market currency; `chargesOf` uses `base_amount` (INR) as gross for a foreign
     payment (fee assumed INR, as Razorpay's example shows). The UPI QR provider stays rupees.
   - The "charged in Indian rupees" note shows only when the picked way to pay charges rupees.
     Pay says the market amount (`payView` `format`).
2. **Only methods that work abroad.** `storeCheckoutMethods(tx, storeId, { currency })`
   (`apps/storefront/src/lib/payments.ts`, `methodsAbroad`): on a non-rupee market only providers
   with `chargesPresentment`. Razorpay shows as cards (Visa/Mastercard/Amex marks, plus PayPal when
   the new Razorpay field "Offer PayPal to shoppers abroad" is on) and its Checkout hides UPI,
   netbanking, EMI and cardless EMI (`buildAbroadDisplayConfig`, Razorpay's documented `hide`).
   No UPI ID option, no UPI discount (`placeOrder` drops the manual adjustment abroad too).
   `checkoutAction` refuses a method not offered abroad (`errors.methodNotAbroad`) and drops
   rupee-only fallbacks. India is unchanged.
3. **Bank transfer abroad.** Settings → Payments → Manual payment methods → new card "Bank
   transfer abroad" (`apps/admin/src/components/payments/intl-bank-card.tsx`, `intl-bank-dialog.tsx`,
   copy `data/intl-bank.ts` + Hindi). One account per currency (bank, holder, account number or
   IBAN, routing code, SWIFT, instructions), stored as `store.payments.intlBank`
   (`IntlBankSchema` in `core/payments/manual-rows.ts`), saved by `payments.saveIntlBank`
   (`payments-manual.service.ts`). It rides on the `manual` provider: the accounts reach checkout
   as the `intlAccounts` config key; an order abroad gets only the account in its currency and the
   dollar amount (`ManualInstructions.intlBank` / `amount`), shown on the thank-you page, the
   balance page and in the order email. The order waits as payment pending and staff mark it
   paid, as today.
4. **Delivery line in the market currency.** The checkout's Delivery row and minimum-order note use
   `useFormatPaise` (`checkout-form.tsx`), so `/us` reads "ShipGlobal Direct Commercial · $12.30".

## Tests

- New: `core/src/payments/market-currency-payment.test.ts` (DB: dollar total recorded, dollars
  asked, rupee/short capture refused, dollar capture marks paid, refunds add up to the dollars),
  `core/src/payments/presentment-charge.test.ts`, `core/src/markets/order-presentment.test.ts`,
  manual provider and manual-rows cases, `payments-razorpay/test/presentment.test.ts`. All run here.
- Run here: core `src/payments`, `place-order`, `refund`, store credit checkout, `src/markets`,
  `src/notifications`; Razorpay package; storefront `checkout-preview`, `checkout-market`; admin
  i18n. Typecheck: payments, payments-razorpay, core, money, api, storefront, admin.

## Left to do / for the owner to check

- Razorpay: international payments and the currencies must be on in the dashboard; turn PayPal on
  there, then tick "Offer PayPal to shoppers abroad" on the Razorpay connect page. Test one /us
  order in test mode: amount in USD, cards and PayPal only, capture, part refund.
- Razorpay does not document whether `fee` is INR for a foreign payment; we assume INR (its example
  fits). Check the first live fee against the dashboard.
- The thank-you and account order pages still print the order in rupees (the instructions for a
  transfer abroad show the dollar amount).
- Enter the real account details for each currency in Settings → Payments (nothing is filled in).
