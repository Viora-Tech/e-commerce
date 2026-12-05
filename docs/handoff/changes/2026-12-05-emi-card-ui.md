# EMI card under the price and a plans sheet

**5 December 2026, on `dev`.** Follows `2026-12-05-emi-multi-provider-snapmint.md`. The owner
picked option B of the EMI mockups: a card under the price instead of the thin text line.

## What changed (shopper side only)

- **Card under the price** (`packages/blocks/src/app-blocks/emi-offers-block.tsx`): a rounded,
  bordered card with an "EMI" badge, the cheapest plan's monthly amount in large type
  ("₹900/month", or "from ₹225/month" when it is an estimate), a green "No extra cost" chip only
  when the plan it names comes from the provider's own terms and adds nothing, small provider
  marks (snapmint + UPI, Razorpay, Cashfree: only providers with a plan for the price) and
  "View plans ›". The whole card is one button that opens the sheet. Recomputed for the
  selected variant as before (`EmiOffers` in the storefront calls `emiOfferFor`).
- **Plans sheet**: the theme's `offer-modal` dialog on desktop, a bottom sheet up to 40rem
  (grab bar, slides up unless reduced motion). Head: "EMI & pay later" and
  "₹2,699 in easy monthly parts". Tabs "UPI / Debit card" (Snapmint) and "Credit card"
  (Razorpay, Cashfree), each only when a provider in it has a plan; no tab bar with one tab;
  the tab of the plan the card names opens first (`emi-plans-list.tsx`). Rows
  (`emi-plan-row.tsx`): "₹X/month × N", "₹Y today · Total ₹Z", chip "No extra cost" or "+₹N".
  Estimates show only the monthly row plus the estimate note (no today, total or cost claim).
  Razorpay's official Affordability Widget still replaces its rows where it draws. Footer:
  "You choose your plan at checkout. The final amount is set there."
- **Whole rupees** everywhere in the card and sheet (`formatRupees`: nearest rupee, Indian
  grouping, always ₹ since EMI is India-only). A no-cost plan's total is the price itself
  (Snapmint rounds each part, so ₹900 × 3 would read ₹2,700 next to "No extra cost").
- Pure rules in `emi-offers-view.ts`: rounding, cheapest plan, the "No extra cost" decision,
  tabs, marks. Copy in `packages/blocks/src/data/emi-offers.ts` (shopper copy in
  `packages/blocks` has no Hindi overlay; that mechanism is admin-only). CSS in
  `styles/component-app-blocks.css`, rem, colours from theme tokens mixed with `--color-ink` /
  `--color-bg` so it works on the dark imported Waimers theme and on light themes; brand marks
  keep literal brand colours.
- **Snapmint plans fix** (`apps/storefront/src/lib/snapmint-terms.ts`): the read was aborted
  at 1.5 s and a failure kept for 10 minutes, so one slow first read (cold dev server compiling
  the page, slow TLS) made every page show the estimate. Now the page waits at most 1.5 s, but
  the read carries on (up to 10 s) and fills the cache for the next page. Snapmint's script
  itself answers fine for the local store (about 0.5 s) and parses to its plan.

## Render paths

- React product page (`UnderPrice` → `EmiOffers` → `EmiOffersBlock`) and the
  `emi-pay-later/EmiOffers` theme app block draw the same card and sheet.
- The plain-HTML path (`lib/plain-html/*`) draws only home and `/pages/<handle>`, never
  product pages, and pages with React app blocks go back to the React path, so nothing to do
  there.

## Not changed

Admin EMI settings page (its preview line still says "or from ₹X/month with EMI · View plans"),
checkout, the theme switch `showEmiHint`.

## Tests

- `packages/blocks/test/emi-offers-view.test.ts` (new): rounding, totals, cheapest pick,
  "No extra cost", tab visibility, marks.
- `packages/plugin-emi/test/blocks.test.tsx`: updated for the card; new case for a no-cost
  Snapmint plan.
- Ran: those two, `packages/blocks` `app-blocks.test.ts`, `razorpay-affordability.test.ts`,
  all of `plugin-emi`; typecheck of blocks, plugin-emi, storefront; lint:components clean for
  the touched files.

## Not verified

- The two-tab sheet and Razorpay's widget in it on a real page: locally only Snapmint is ready
  (Razorpay's EMI is not on), so the page showed one provider and no tab bar. Tab rules are
  covered by the unit test.
