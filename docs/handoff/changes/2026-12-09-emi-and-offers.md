# EMI & offers: rename, Offers card and tab, Snapmint fine print

**9 December 2026, on `dev`.** Follows `2026-12-09-emi-app-redesign.md` and
`2026-12-09-emi-sheet-polish.md`. Owner-approved scope; cart and checkout unchanged.

## 1. Rename

"EMI & pay later" is now **EMI & offers** wherever it is shown: the manifest name
(`packages/plugin-emi/src/plugin.ts`), the App Store catalogue (`catalogue.generated.ts`,
regenerated), billing (`core/src/billing/apps.ts`), the theme editor's Apps tab
(`commerce.blocks.config.ts`), the admin page title (`data/emi.ts`, Hindi "EMI और ऑफ़र"), the
API's "install first" message, Razorpay's "works with" line and the merchant guide (title, App
store table, guides list). The app id (`emi-pay-later`), the route and the guide URL
(`/merchant-guide/apps/emi-and-pay-later`) are unchanged.

## 2-3. Offers card and Offers tab (product page)

- Third card beside Card EMI and Cardless EMI: "Offers" badge, "4 offers", "save up to ₹404"
  (largest rupee saving among the rows), View offers. Three cards share a row; in a buy box
  under 34rem (container query) Offers takes its own row; phones stack as before. Clicking opens
  the same sheet on a new **Offers** tab after the EMI tabs; the sheet is titled "EMI & offers"
  when the tab exists.
- Rows, grouped: **Payment offers** (the store's UPI discount, the same `upiDiscount` the page
  already reads, saving worked out with `upiPricePaise` exactly as checkout charges it, e.g. "3%
  off with UPI · Save ₹405"; then the merchant's bank and card offers, title + optional detail,
  no saving claimed), **Discounts** (picked codes, each with Copy code, then automatic
  discounts; "10% off · with code SAVE10 · Save ₹1,100"; a minimum order or item count is said
  and no saving is claimed when one item does not reach it), **Shipping** ("Free shipping on this
  item", "Add ₹X more for free shipping" + "Free shipping on orders above ₹Y", or "Free shipping
  on every order" when the store charges none).
- Amounts are worked out in the browser for the selected variant (`dealItems`,
  `packages/blocks/src/app-blocks/emi-deals-view.ts`); the server hands over plain facts
  (`EmiDeals`, `apps/storefront/src/lib/emi-deals.ts`, store-cached per product, dates filtered on
  every request).
- **Code privacy**: `dealDiscountsFor` (`packages/plugin-emi/src/deals.ts`) shows a code only if
  its id is in the merchant's picked list; the storefront query also reads only picked code ids
  (plus active automatic discounts), so other codes never leave the database. Hidden as well:
  disabled, not started, ended, used up, for some customers only, app-owned (Cart drawer tiers),
  buy X get Y / combo / gift types, discounts not reaching the product or its collections.
- **Free shipping**: new `productShippingHintFor` (core `shipping/profiles-service.ts`), the
  cart's `cartShippingHintFor` logic for one product's shipping profile. With the Delivery
  options app active (Waimers) the cart promises nothing and so does the Offers tab: the
  shipping row is hidden, because price depends on courier, PIN and rules.
- **Loyalty points: dropped by the owner mid-build (9 Dec).** Loyalty stays separate; there is no
  loyalty kind in the tab, card or settings, and the Loyalty app's box under the buy button is
  untouched.
- The Offers card shows only where the EMI cards show (India, EMI ready, price at or above the
  app's lowest price); `layout="line"` (cart, checkout) gets no offers.

## 4. Settings

`settings.offers` in `store.apps['emi-pay-later']` (no migration), all off by default so old
settings read exactly as before: `payment`, `bankOffers` (max 8, title max 80, detail max 120,
empty-title rows dropped on save), `discounts`, `codeIds` (max 20, deduped), `freeShipping`.
Admin: new **Offers** card under "Where shoppers see it" (`offers-card.tsx`,
`bank-offers-editor.tsx`, `offer-codes-picker.tsx`): a switch per kind; under Payment offers the
add/remove rows; under Discounts the picked codes (with "Not active now" when a picked code would
not show today) and a shadcn Select to add one. Codes come from new `api.emi.offerCodes`
(Discounts read permission; the merchant's own codes, newest 200). Manifest `access` now also
reads `discounts` and `collections`. The existing offers line setting is unchanged.

## 5. Fine print per provider

The sheet foot's line under "Buy with this plan" now follows the picked plan's provider:
Razorpay "Plans come from Razorpay; your bank sets the final plan.", Cashfree the same with
Cashfree, Snapmint "Plans come from Snapmint; Snapmint sets the final plan."

## Tests

- `packages/blocks/test/emi-deals-view.test.ts`: UPI saving (₹13,499 at 3% = ₹405), fixed UPI,
  UPI fee ignored, bank offers, code saving and copy value, automatic, minimum order / items, free
  shipping lines, summary count and best saving, groups.
- `packages/blocks/test/emi-sheet-offers.test.tsx`: Snapmint and Razorpay fine print, Offers tab
  markup (groups, Copy code), no tab without offers.
- `packages/plugin-emi/test/deals.test.ts`: code privacy (unpicked codes never shown, picked
  order), live/date/usage/eligibility/type filters, products and collections scope, per-product
  value, settings defaults and old settings, row cleanup.
- `packages/plugin-emi/test/blocks.test.tsx`: Offers card markup, unchanged cards without offers.
- Ran: those files, `emi-offers-view.test.ts`, `loyalty-storefront.test.tsx`, all plugin-emi
  tests; typecheck of `packages/plugin-emi` and `packages/blocks`; narrow `tsc` on the changed
  storefront files (product page included) and the admin EMI components.
- Not run: core `profiles-service.test.ts` (needs the test database), api tests, full suites.

## Follow-ups

- Free shipping under the Delivery options app is not shown (no cheap, correct per-product
  answer); a rule-price "Free" for the product could be read later.
- Bank and card offers are display text only; the real offer must be set with the gateway.
- Admin live preview does not draw the Offers card yet.
