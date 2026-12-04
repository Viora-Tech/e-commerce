# Product payback report (Analytics › Reports › Finance)

Committed straight on `dev` (owner-approved spec, 4 Dec 2026). No migration. Existing Profit
reports, order pages and product pages unchanged.

## What changed

- New report `product-payback` (`packages/api/src/services/analytics-reports.ts`, Finance, next
  to Profit by month / by product), `ranged: false`.
- Rules, pure: `packages/api/src/services/reports/payback-calc.ts` (`variantPutIn`,
  `paybackStatus`, `productPayback`). Loader: `reports/payback.ts`.
  - **Bought**: Σ `purchase_order_line.received`.
  - **Put in**: Σ received × `landed_unit_cost_paise` (falls back to `unit_cost_paise` for a line
    not landed-costed yet; row marked estimated). A variant with no received PO lines but sales or
    stock: (sold + on hand) × `variant.cost_paise`, marked estimated (null cost counts as 0).
  - **Sold**: units (quantity less restocked, no gift cards) on non-draft, non-test,
    non-cancelled orders. **Left**: Σ max(0, `inventory_level.on_hand`).
  - **Back / Profit so far**: `computeOrderProfit` + `allocateProfit` per line exactly as
    Profit by product does (cancelled orders included for their real costs); Back = allocated
    profit + goods.
  - **Payback** = Back ÷ Put in (null when Put in is 0). **Paid back** ≥ 100%; else **Slow** when
    Left > 0 and no sale in 30 days.
  - Summary (`ReportData.payback` / `ReportResult.payback`, optional): invested, earned back,
    payback, paid back flag, cash in unsold stock (Σ Left × variant cost).
- **All time, not the date range**: payback only means something against everything ever put
  into stock; a range would cut purchases and sales apart. So the page has no range bar.
- Admin: `apps/admin/src/components/analytics/payback/` (4 separate summary cards, All / Paid
  back / Not yet / Slow pill tabs, sortable headers, Progress bar, chips, row opens the
  product). `report-view.tsx` shows it instead of the chart + generic table when
  `data.payback` is set. Export CSV uses the generic columns.
- Copy: `apps/admin/src/data/product-payback.ts` + Hindi `data/hi/product-payback.ts`; column
  and label keys added to `data/analytics.ts` (+ Hindi).
- Merchant guide: `apps/docs/content/merchant-guide/analytics/product-payback.mdx`, linked from
  `overview.mdx`.

## Follow-up: products with no cost (owner-approved, same day)

- A variant "has a cost" when it has received PO lines or `cost_paise > 0`
  (`variantHasCost`). A product whose active variants (received, sold, on hand or Back ≠ 0) all
  lack a cost gets `noCost: true`, status `noCost` (`paybackStatus` column value `noCost`,
  label "No cost"), payback null, and is left out of every summary total (invested, earned back,
  payback, unsold stock, `products`) and of the `profitSoFar` total. `summary.noCostProducts`
  counts them.
- Partly costed product: Put in, Back, Profit so far and unsold stock count only the costed
  variants; Sold, Left, Bought and last sale count all; the row is marked estimated (a no-cost
  variant that never moved does not mark it).
- Admin: fifth tab **No cost** (Not yet excludes no-cost rows), grey "No cost" chip in place of
  the payback bar, and under the cards "{n} products have no cost and are left out of these
  totals." with a **Show them** button that switches to the No cost tab.

- Loss follow-up (owner approved): a product whose Profit so far is below 0 is never Paid back
  (`paybackStatus` needs profit ≥ 0), gets `loss: true` (report value `loss: 1`, summary
  `lossProducts`) and a red "Selling at a loss" chip; new **Loss** tab with count between Slow
  and No cost. A loss product may also be Slow and still shows under Not yet. Export label
  `loss` when it is not Slow. Hindi copy added.

## Known limits

- Stock that predates purchase orders is not in Put in when the variant has any received PO line
  (Left can exceed Bought). Spec as approved; revisit if the owner wants opening stock counted.
- On the local copy most variants still lack costs, so 183 of 187 Waimers products are
  estimated and the business payback reads very high.

## Tests

- `packages/api/test/product-payback.test.ts` (14 pure tests after the no-cost follow-up, 17
  after the loss follow-up): passed.
- Typecheck `packages/api`, `apps/admin`: passed. `apps/admin` `src/lib/i18n.test.ts`: passed.
- `lint:components`: no findings in the new files.
- Ran the builder against the local database (Waimers: 187 rows, ~1.5 s).
