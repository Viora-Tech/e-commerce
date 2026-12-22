# Buy with EMI in the EMI sheet, honest Snapmint badge (22 Dec 2026)

Owner approved, all shops.

## What shoppers see

- Product page, "EMI options" sheet: the foot under the plans list (it stays put while the list
  scrolls) now has the picked plan ("Snapmint · 3 months", "₹4,500/month"), a full-width
  **Buy with EMI** button and, under it, the small line "Pick EMI when you pay. Your bank or lender
  sets the final plan."
- Buy with EMI buys the selected variant and quantity like Buy it now (its own cart, the same
  `buyNow` action) and opens checkout with the way to pay already picked.
- Pre-orders can now be bought from the sheet too (the button was hidden on them before, which is
  why Waimers' pre-order mouse showed no button). When the variant cannot be bought the button is
  off with the reason under it, in the buy buttons' words: Sold out, Not out yet, Price coming
  soon, Not available in your country.
- Checkout: the pill beside Snapmint says "No-cost EMI on UPI" only when the shop adds no Snapmint
  fee; with a fee (Waimers' +5%) it says "EMI on UPI".
- Product page EMI banner and sheet: Snapmint plans are no longer called "No Cost" / "0%" while the
  shop adds a Snapmint fee at checkout.

## How the way to pay is picked

Already existed: `/checkout/start?pay=<snapmint|razorpay_emi|cashfree_emi>` rides through the
branded-checkout hand-off, `parseCheckoutPay` drops any other value, and the payment step opens on
it only when the store offers that provider for the cart (`lib/checkout-pay.ts`, tested).
New: `emiBuyChoice` (`packages/blocks/src/app-blocks/emi-offers-view.ts`) picks the value: the
picked plan's provider (a plan under EMI on UPI = Snapmint, a bank = Razorpay card EMI); with no
pick, Snapmint when it is the only provider, else Razorpay.

## Files

- `packages/blocks/src/app-blocks/emi-sheet.tsx`, `emi-offers-block.tsx`, `emi-offers-view.ts`
  (`emiBuyChoice`, `emiBuyBlock`), `data/emi-offers.ts`, `styles/component-emi.css`
- `packages/blocks/src/components/blocks-kit/product-page/kit-product-emi.tsx` (Blocks themes,
  Waimers native v2), `components/product-view.tsx` (older product page), `blocks-product-scope.ts`
- `packages/plugin-emi/src/offer.ts`, `offer-for.ts`: Snapmint provider `fee` flag from the store's
  payment adjustments
- `apps/storefront/src/lib/snapmint-badge.ts`, `components/checkout/payment-methods.tsx`,
  `data/checkout.ts`, `components/product/emi-offers.tsx`

No Hindi overlay exists for these texts. Tests: `packages/blocks/test/emi-sheet-offers.test.tsx`,
`emi-offers-view.test.ts`, `packages/plugin-emi/test/offer.test.ts`,
`apps/storefront/src/lib/snapmint-badge.test.ts`.

## Check on live

Open a Waimers product (also a pre-order one), open EMI options, pick a Snapmint plan, Buy with EMI:
checkout should open with Snapmint picked and the pill reading "EMI on UPI". Pick a bank plan:
Razorpay picked.
