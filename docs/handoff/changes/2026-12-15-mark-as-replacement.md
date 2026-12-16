# Mark as replacement: two linked orders, one sale, one profit

Branch dev. Migration 0300_order_replacement.

## What changed

- **Order page → More actions → Mark as replacement** (Organise group), also on imported orders.
  The dialog picks the old (faulty) order, the company's credit, whether the item is back and a
  reason. Once linked: **Edit replacement** and **Remove replacement link**.
- A **Replacement** card on both orders: the link, one combined profit with its lines, what is
  missing from it, and GST facts (read only). An exchange made from a return shows the same card
  by itself, with nothing saved until someone edits it.
- **The one rule for figures** is `packages/core/src/order/replacement-sql.ts`:
  `order.carried_over_paise` is the part of a replacement paid with the old order's store credit.
  `newMoney(amount)` scales a figure to the rest, `countsAsOrder` leaves out a replacement with no
  new money. Any new report that sums order money or counts orders must use both. Null on every
  order that is not a replacement.
- `carried_over_paise` = min(store credit spent on the new order, less what went back to credit;
  the money kept on the old order). Kept right by `recomputeOrderStatuses` and by every link change
  (`replacement-links.ts`).
- Profit (`order/profit.ts`) takes the carried money off net sales and adds the company's credit.
- GST is never touched: no queue row, invoice or credit note, and the GST reports read the same
  figures as before.
- "First order" on the customer card was wrong: the order's own time was compared as a JS Date
  (milliseconds) with the column (microseconds), so an order placed here never counted itself. It
  now compares inside Postgres and reads "2nd of 3 orders". Cancelled orders count, as on the
  customer's own page.
- The return page said store credit is a gift card. It is the customer's balance.

## Figures left as they were on purpose

GST reports and queue, plan billing, platform totals, loyalty, affiliates, payments by method,
shipments and RTO, stock and reorder, A/B results, and the lists of orders themselves.

## Tests

- core: `order/replacement.test.ts` (the real case: #2601 for #1559), profit, reports, customers.
- api: `test/order-replacement.test.ts` (every report before, after and after removing; GST the same).
- admin: `replacement-lines.test.ts`, `order-action-menu.test.ts`.

## Left to do / for the owner to check

- An imported order has no delivery, packing or fee costs. The card leaves them out and says so;
  the Profit report still estimates delivery for imported orders, as it always did.
- Ask AI's profit per product counts the replacement's cost but not the company's credit.

## Fixed while testing in Chrome (15 Dec, evening)

- The company's credit refused paise: `MoneyInput` had no `step`, so the browser stopped the form at
  6608.54. It is `step="any"` now, for every money box that uses it.
- "−₹122" broke after its sign beside a long label: `TotalsList` keeps a figure on one line.
- The card's menu cut off "Remove replacement link"; it says "Remove link" there.

Checked: link (−₹4,210.58), credit 6608.54 (₹2,397.96), remove. Not checked: Hindi, phone width.
