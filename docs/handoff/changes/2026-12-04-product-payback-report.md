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

## Known limits

- Stock that predates purchase orders is not in Put in when the variant has any received PO line
  (Left can exceed Bought). Spec as approved; revisit if the owner wants opening stock counted.
- Products with no cost anywhere show Put in ₹0 and no payback %.
- On the local copy most variants still lack costs, so 183 of 187 Waimers products are
  estimated and the business payback reads very high.

## Tests

- `packages/api/test/product-payback.test.ts` (11 pure tests): passed.
- Typecheck `packages/api`, `apps/admin`: passed. `apps/admin` `src/lib/i18n.test.ts`: passed.
- `lint:components`: no findings in the new files.
- Ran the builder against the local database (Waimers: 187 rows, ~1.5 s).
