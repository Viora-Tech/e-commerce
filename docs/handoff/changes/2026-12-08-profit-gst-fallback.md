# Profit no longer counts GST as profit on Indian orders that saved no GST

**8 December 2026, on `dev`.** No migration. No data changed on live.

About 1,200 domestic orders on live have `order.tax_paise = 0` although their prices had GST inside:
1,153 imported from Shopify and 50 Koomerce orders from 19 Aug to 9 Nov 2026 (placed before Charge
GST was on). The order Profit card and the Profit reports took net sales as the whole total, so GST
showed as profit. Example #2445: ₹26,361 total, shown as ₹26,361 net sales; really ₹22,339.83.

## Changes

- `packages/core/src/order/profit-gst.ts` (new, pure, re-exported by `order/profit.ts`):
  `gstInsideTotal(total, lines)` takes the lines' blended GST share (gross × rate ÷ (100 + rate),
  weighted by gross) off the whole total, so shipping and discounts carry the same share.
  `estimatedGst(total, lines, storeRates)` picks each line's rate: the rate saved on the line when
  above 0, else the product's now (variant, else product, else the store default rate, which is
  18% without a store row). Gift cards and variants with Charge GST off carry none; a composition
  store carries none. No priced lines: the whole total at the store rate.
- `packages/core/src/order/profit-service.ts` (`profitFacts`, used by both the order card and
  api `reports/profit.ts`): reads `order.tax_regime`, each line's saved rate, `variant.taxable` and
  the effective product rate. When `tax_regime = 'domestic_gst'` and `tax_paise <= 0`, it passes
  the worked-out GST as `taxPaise` with `gstEstimated: true`. Exports (`export_lut`,
  `export_igst`) and orders with GST saved are unchanged. `computeOrderProfit` stays pure.
- `ProfitInput.gstEstimated?` and `OrderProfit.flags.gstEstimated` (`order/profit.ts`).
- Admin Profit card shows the note "GST was not saved on this order, so it is worked out from the
  products' GST rates." (`notes.gstEstimated` in `data/order-cards.ts`, Hindi in
  `data/hi/order-cards.ts`, `NOTE_ORDER` in `components/orders/profit-card.tsx`).

## Tests

- `packages/core/src/order/profit.test.ts`: `gstInsideTotal`, `estimatedGst` rate choice, and #2445.
- `packages/core/src/order/profit-service.test.ts`: "orders that saved no GST" (store default,
  product rate, export and saved GST untouched).

## Notes

- Only profit changes. Sales/tax reports and GST invoices still read `order.tax_paise` as saved.
- #2445 (₹26,361, cost ₹18,587.19, delivery ₹347.39, 18%): GST ₹4,021.17, net sales ₹22,339.83,
  profit before packing and payment fees ₹3,405.25 (was ₹7,426.42).
