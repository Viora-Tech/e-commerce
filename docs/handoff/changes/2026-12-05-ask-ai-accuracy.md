# Ask AI accuracy and simple answers (5 Dec 2026)

Fixes from the Ask AI audit on the Waimers live admin (20 questions: 11 right, 6 partly right,
2 wrong, 1 refused). The model copied tool numbers correctly every time. The mistakes came from
the tools, the periods they picked and gaps in the query language.

## What changed

- **Like-for-like periods** (`packages/api/src/services/ai/periods.ts`). A period that is still
  running is compared with the same days of the one before, up to the same time. For example,
  this week so far is compared with the same days last week, and today with yesterday up to the
  same time. Last month is compared with the whole month before. Each period gives `prevLabel`
  ("the same days last month (1–5 Nov)"). Dates read "5 Dec", "1–30 Nov" or "28 Nov – 5 Dec".
  `periodInput(days, defaultPeriod)` lets a tool default to `last_month`.
- **One sales definition** (`packages/api/src/services/sales-definition.ts`). Sales is what
  shoppers paid on orders that are not cancelled, draft or test orders. Net sales is the product
  price after discounts, before shipping and GST. Refunds are a separate number and are never
  taken off. Home's goal ring (`dashboard.service.ts`), `salesSummary` and the analytics query's
  `total_sales` / `net_sales` all use it. Before this, `salesSummary` took refunds off and the
  query did not.
- **salesSummary** leads with Sales (Home's number), then gives the change in words ("up ₹5,000
  (12%)") and what it was compared with. It also gives orders, average order value, net sales,
  cancelled orders, refunds, discounts, visits and conversion, all with the earlier number.
- **Stock tools** (`stock-tools.ts`, new). They count only products for sale: tracked variants
  that are not archived, of active products, so drafts are left out.
  - `stockSummary`: in stock, low, out of stock and oversold; products to restock; units in
    stock; stock value at cost, with how many variants have no cost price.
  - `lowStock`: now takes `kind` (low / out / oversold) and the store's own low-stock level, and
    leaves drafts out.
  - `slowMovers`: products with stock and no sale in N days (default 60), with units, value at
    cost and when each last sold. Products added in that window are left out.
- **orderRates** (`rate-tools.ts`, new). Gives the cancel, refund and return rates, already
  worked out. It defaults to last month and also gives the month before. If the period is still
  running, it says the rates can rise.
- **pendingOrders** uses the Orders page Unfulfilled tab rule (`viewFilter('unfulfilled')`) and
  leaves test orders out. It counts paid orders with `UNPAID_PAYMENT_STATUSES`, so partly
  refunded orders count as paid. Cash on delivery is its own line. Counts and values are no
  longer capped at 200. `olderThanDays` defaults to 0 (all).
- **abandonedCheckouts** takes named periods. `abandonedStats` in core takes optional
  `since` / `until`.
- **topProducts**: uses left joins, so lines of deleted products still count, and breaks ties
  by sales and then by name.
- **Query language** (`packages/core/src/analytics-query`, `analytics-query-sql.ts`):
  - `FROM sales`: new fields `cancelled_orders`, `cancelled_sales`, `cancel_rate`,
    `new_customers` and `returning_customers`. When a query reads a cancelled_* field,
    cancelled orders become rows. Every other metric still leaves them out with FILTER.
  - `FROM products`: new fields `gross_profit` (lines with a known cost only),
    `sales_with_cost`, `products_without_cost` and `return_rate`. The joins are now left joins.
  - New field type `percent`, stored as 0–1. In HAVING it is typed as a percent:
    `HAVING return_rate > 10`.
  - `payment_status` and `fulfillment_status` refuse values that do not exist. For example,
    `payment_status = 'cancelled'` now gives an error that points to `cancelled_orders`, where
    it used to return 0 without saying why.
- **Answer style** (`packages/ai/src/assistant/prompt.ts`). The first line is one short sentence
  with the number and the period. Money uses Indian grouping, as the tools format it, and dates
  read like "5 Dec". Comparisons are in words. The answer adds 3 to 5 bullets at most, and no
  tables unless asked. It uses plain words and never short forms like AOV or SKU. It says in one
  line when data is missing, never guesses, and names the page to check when it cannot answer.
  The new tool guide tells the model which tool answers which question, and that rates default
  to last month.

## Notes

- Home's "Restock N products" still counts draft products. `stockSummary` leaves them out, so
  its number can be lower.
- The analytics reports (`reports/sales.ts`) still subtract returns in their own "Net sales"
  column. They were not part of this change.

## Tests

- `packages/api/test/ai-periods.test.ts` and `ai-answer-words.test.ts`: pure tests.
- `packages/api/test/ai.test.ts`, block "Ask AI accuracy". Uses the test database:
  - `pendingOrders` statuses
  - stock tools
  - `orderRates`
  - the same sales number in `salesSummary`, the query and Home
  - counting cancelled orders
- `packages/core/src/analytics-query/where.test.ts`: refused status values, the new fields and
  the reference text.
- `packages/ai/test/assistant.test.ts`: the answer-style rules.
