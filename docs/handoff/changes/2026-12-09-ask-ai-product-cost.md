# Ask AI: product cost price and profit before GST

Branch `fix/ask-ai-product-cost` (from `origin/dev`). No migration.

Live test 9 Dec: "What does one UNIUS Black Lotus mouse cost us and what is the profit per
piece?" Ask AI said there was no cost price on the product (wrong: `variant.cost_paise` =
913186) and gave ₹4,367 profit per piece = ₹13,499 − ₹9,132, counting the 18% GST inside the
price as profit. Before GST the price is ₹11,440, so the real gross profit is about ₹2,308.

## What changed

- `productDetails` (assistant `read-tools.ts`) now gives each variant's cost price (or "not set
  on this variant (no cost price)"), the GST rate included in the price, the price before GST
  and the profit per piece before GST. The lines come from a new pure helper
  `packages/api/src/services/ai/assistant/variant-facts.ts`. The GST rate is worked out the
  way checkout charges it: the variant's rate, then the product's, then the store default, none
  for a product without Charge GST, a gift card, or a store on the composition scheme. The tool
  description lists the new fields.
- Analytics query (`analytics-query-sql.ts`, FROM products): `gross_profit` and
  `sales_with_cost` are now before GST, matching Analytics › Profit (PROFIT_FORMULA, net sales
  without the GST inside them). Exports keep the price whole; an Indian order that saved its GST
  takes its own GST share off ((total − GST) ÷ total); an Indian order that saved none (Shopify
  imports, or placed before Charge GST was on) takes the line's rate off, as `estimatedGst`
  (`order/profit-gst.ts`) does. This is the "Reports" query Ask AI ran, and the same query the
  admin custom report uses, so both now agree with the Profit report.
  `gross_sales` and `cost` are unchanged.
- Field and reference text (`core/analytics-query/schema.ts`, `reference.ts`) and the assistant
  prompt (`packages/ai/src/assistant/prompt.ts`) say gross profit is before GST, and that profit
  per piece is the price before GST minus the cost price, never the price minus cost.

## Tests

- New `packages/api/test/ai-variant-facts.test.ts` (pure): passes with `bun test` (the worktree
  had no `node_modules`, so vitest did not run).
- Not run: `packages/api/test/analytics-query.test.ts` (database) and typecheck. Run on `dev`:
  `cd packages/api && bunx vitest run test/analytics-query.test.ts test/ai-variant-facts.test.ts test/ai-assistant.test.ts`
  plus `bun run --cwd packages/api typecheck`.

## Check on localhost

Ask AI: "What does one UNIUS Black Lotus mouse cost us and what is the profit per piece?"
Expect cost ₹9,132 and about ₹2,308 profit per piece before GST. A custom report
`FROM products SHOW gross_profit, sales_with_cost GROUP BY product_title` should now show
smaller (before GST) numbers than before.
