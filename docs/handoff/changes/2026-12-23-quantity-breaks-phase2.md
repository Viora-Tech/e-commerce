# Quantity breaks phase 2: free gift, add-ons, A/B test (23 Dec 2026)

On `dev`, not released. Migration `0324_quantity_break_extras` (additive: nullable `gift`, `addon`,
`ab_test` on `quantity_break_deal`; `deal_extra` on `cart_line` and `order_line`; `deal_gifts` on
`cart`; new `quantity_break_ab_visit` table with RLS). Figma section `1428:25320`.

Everything is off per deal; a deal saved without extras behaves as in phase 1.

## Owner answers (23 Dec) and where they live

1. Gift must be in stock; out of stock it hides, the card says "Gift out of stock", the deal price
   still works (`planDealExtras` in `packages/core/src/quantity-breaks/extras.ts`, `dealExtrasView`).
2. Gift per tier (`gift.tiers`, admin Gift tab).
3. Shopper picks the gift's colour/size from in-stock variants (`break-gift.tsx`); a gift that left
   comes back only in the picked colour.
4. The gift is a real ₹0 order line with its own HSN and reserved stock (`deal_extra` on the line).
   GST treatment waits on the CA.
5. Up to 3 add-ons, never pre-ticked (`MAX_DEAL_ADDONS`, `use-break-extras.ts`).
6. Add-ons (and gifts) never count toward the tier: excluded from the discount cart and reprice.
7. A/B: 50/50 by `wc_vid` visitor (1-year cookie, consent only), so the same version for 30+ days;
   B may be "no deal" (`ab-test.ts`, `ab-rules.ts`).
8. Winner by revenue per visitor, Welch's z-test on per-visitor spend, "Confident" at 95%; needs 100
   visitors per version and 10 orders. The merchant presses Use B / Keep A (`endDealTest`).
9. Below the tier the gift leaves on its own and the cart says "Add N more to get your free gift";
   the shopper can remove it and it stays removed (`priceDealExtras`, `cartGiftNeeds`).

The server prices every extra line on each cart read and in placeOrder; the browser sends ids only.

## Follow-ups done the same day

- A code that takes the deal's place takes the gift and add-on prices too (cart and placeOrder).
- Buy it now carries the picked gift and ticked add-ons.
- Results tab has the chart by day and the "which tier shoppers picked" table.
- Visit rows: once a day per visitor per deal, at most 30 new visitors a day per address per deal.

## Watch

- Add-ons go in at quantity 1, first in-stock variant.
- The owner's uncommitted `wc_ab` marker files are not used (consented visitors already skip the CDN).
- Gift GST waits on the CA.
