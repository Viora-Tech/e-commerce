# EMI widget in Razorpay's Affordability Widget style, Buy with a plan

**8 December 2026, on `dev`.** Follows `2026-12-05-emi-card-ui.md`. Owner-approved: copy the look
of Razorpay's Affordability Widget (EMI² widget), split plans by provider, and let a shopper buy
with a plan, landing on checkout with that way to pay picked.

## What changed (shopper side)

- **Line under the price** (`packages/blocks/src/app-blocks/emi-offers-block.tsx`): the card is now
  one small bordered line, "EMI from ₹X/month", "No cost EMI available" when the named plan is the
  provider's own and adds nothing, provider marks, "View plans ›". The whole line opens the sheet.
- **Sheet tabs by provider** (`emi-plans-list.tsx`, `emi-offers-view.ts`): "Card EMI" (Razorpay,
  plus Cashfree's card EMI) first, then "Cardless EMI / Pay later" (Snapmint, "Pay by UPI").
  Tab ids are now `card` / `cardless`. Still no tab bar with one tab.
- **Card EMI = Razorpay's banks** (`emi-bank-list.tsx`): Credit card / Debit card switch (only when
  both exist), then each bank ("HDFC Bank", "from ₹X/month") as a `<details>` accordion (one open,
  the first open), each tenure row "₹X/month × N", "Interest ₹Y (15% p.a.) · Total ₹Z" or
  "No extra cost" at 0%. Bank names from Razorpay codes in `data/emi-offers.ts` (`banks`), unknown
  code shown as is.
- **Where the banks come from**: Razorpay's public Methods API
  (`GET https://api.razorpay.com/v1/methods?key_id=<rzp_ key id>`, `emi_plans`: per bank code a
  `min_amount` in paise and tenure → yearly rate; `_DC` codes are debit card EMI). Parsed and
  worked out in `packages/plugin-emi/src/razorpay-plans.ts` (reducing-balance EMI formula, bank
  minimums). Read by the storefront server in `apps/storefront/src/lib/razorpay-emi-terms.ts`, same
  cache rules as Snapmint (6 h, failures 10 min, page waits ≤ 1.5 s). Product page:
  `withEmiPlans` (Snapmint + Razorpay in parallel); tiles: `storeTileEmi` uses only what is kept.
  `EmiProviderConfig` razorpay has optional `banks`; `withRazorpayTerms` fills it.
  Razorpay's plans across banks give `plans` (best monthly per tenure) for the line and tiles.
  When the banks cannot be read, Razorpay falls back to before: Razorpay's own widget in the sheet,
  else our estimate.
- **Buy with this plan**: every plan row has the button when the product page passes `onBuy`
  (`ProductView` → `UnderPrice` → storefront `EmiOffers` → `EmiOffersBlock`), only while the
  selected variant can be bought (purchasable, not pre-order, not launching, sold here). It adds
  the selected variant, quantity 1, reports AddToCart to pixels, then goes to
  `/checkout/start?pay=<choice>` (`snapmint`, `razorpay_emi`, `cashfree_emi`). A refusal shows
  "Could not add this to your cart…" in the sheet foot. The theme app block
  (`emi-pay-later/EmiOffers`) has no `onBuy`, so it shows plans without buttons as before.

## Checkout preselect

- `apps/storefront/src/lib/checkout-pay.ts`: `parseCheckoutPay` (exact known values only),
  `payQuery`, `preselectedPayment(pay, offered)` (snapmint → `snapmint`, razorpay_emi →
  `razorpay`, cashfree_emi → `cashfree`; null when that provider is not offered for this cart).
- `?pay=` rides the hand-off: `/checkout/start` → `checkoutHandoffTarget({ pay })` →
  `/c/<token>?pay=` → `/checkout?pay=`; the checkout page's own redirect to `/checkout/start`
  keeps it too. Checkout page parses it (ignored on a market abroad) and passes `pay` to
  `CheckoutForm`; `useCheckoutForm` starts on the preselected method and keeps it over a restored
  draft's method. No `pay` (or unknown / not offered): unchanged default.
- **Razorpay opening on card EMI**: with `razorpay_emi` preselected the form stores a flag in the
  tab's `sessionStorage`; the pay page (`pay-client.tsx`) reads it once and passes the options
  through `emiFirstOptions` (`lib/razorpay-emi-first.ts`): a `config.display` block
  `{ method: 'emi' }` first in `sequence` over Razorpay's default blocks (or the merchant's own EMI
  block moved first when only their methods show), and `prefill.method: 'emi'` when contact and
  email are prefilled. EMI hidden (abroad) or not offered: options untouched.

## Not changed

Admin EMI settings page (its preview line still has the old wording), the Hono spike (still reads
only Snapmint), checkout's EMI line under the total, the plain-HTML path.

## Tests

- New: `packages/plugin-emi/test/razorpay-plans.test.ts`, `apps/storefront/src/lib/checkout-pay.test.ts`,
  `apps/storefront/src/lib/razorpay-emi-first.test.ts`.
- Updated: `packages/blocks/test/emi-offers-view.test.ts` (provider split, pay choice, banks),
  `packages/plugin-emi/test/blocks.test.tsx` (line), `apps/storefront/src/lib/checkout-handoff.test.ts`.
- Typecheck: blocks, plugin-emi, storefront clean. `blocks/test/app-blocks.test.ts` has one
  failure unrelated to this change (`owners` now carries `appId`).

## Not verified

- Razorpay's Methods API answer for the live Waimers key, and whether the browser-free server
  fetch is allowed for it (docs show it with the key id only). If it fails, the sheet falls back.
- Razorpay honouring `prefill.method: 'emi'` with our display blocks on a real payment.
