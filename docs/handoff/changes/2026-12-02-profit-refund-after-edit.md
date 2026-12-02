# Profit: a refund after an order was edited down is taken off once

Committed straight to `dev`. No migration, no data change: profit is computed on read.

## What was wrong

`computeOrderProfit` (packages/core/src/order/profit.ts) took refunds off the order total. When an
order's total was lowered after the shopper paid (order edit / price cut) and the difference was
refunded, the refund came off the already-lowered total, so it was counted twice. Also,
`profitFacts` (order/profit-service.ts) only passed the money taken (`collectedPaise`) for
cancelled or RTO'd orders, so a live order never knew it had been paid more than its total.

Example, #2510: paid ₹7,999, edited to ₹6,500, ₹1,499 refunded, GST inside the total ₹991.53.
Net sales showed (6,500 − 1,499) × 5,508.47 ÷ 6,500 = ₹4,238.13; correct is ₹5,508.47.

## The fix

- profit.ts: kept = money collected less refunds, capped at the order total; when collected is
  not known (null), the total less refunds, as before. PROFIT_FORMULA header updated.
- profit-service.ts: `collectedPaise` is also passed for a live order whose captured payments
  are more than its total. Live orders paid exactly or less still pass null (unchanged).
- Unchanged: a normal partial refund (collected = total), unpaid/COD orders, cancelled orders
  that took nothing (stay 0), RTOs.

## Affected live orders

Net sales and profit were understated on #2470 (₹84.74), #2475 (₹10.16), #2510 (₹1,270.33) and
#2533 (₹0.84). They correct themselves once this is deployed.

## Tests

profit.test.ts: #2510 case, unchanged-order refund, COD/null collected, cancelled with 0.
profit-service.test.ts: a live order paid above its total passes `collectedPaise`.
