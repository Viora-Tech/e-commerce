# Profit: no goods cost on cancelled orders that never shipped (Fixes #1836)

## What was wrong

Profit counted quantity × cost at sale as goods cost on every cancelled order, because units
only counted as "back in stock" through return requests. Cancelling an unshipped order releases
its stock, so those goods never left. On Waimers, cancelled order #1593 (13 × Wooting 80HE TenZ
Takeover) made that product show about −₹99k profit; cancelled orders carried ~₹11.6L of goods
cost in all, and only 2 of them ever had a shipment.

## What changed

- `unitsBackInStock` (pure, `packages/core/src/order/profit.ts`): a cancelled order with no
  shipment has every unit back in stock; otherwise what returns put back (as before).
- `profitFacts` (`profit-service.ts`) loads which orders have any shipment, their own
  (`shipment.order_id`) or a shared box (`shipment_shared_order`), and sets each line's
  `restockedQuantity` through it. The order Profit card, Profit by month, Profit by product and
  Product payback all read these facts, so they agree (units sold there drop to 0 too).
- Courier, RTO and payment fees on cancelled orders still count; sales stay what was collected.
- A cancelled order that did ship keeps today's behaviour: return requests decide restocks.
- Follow-up (Refs #1836, owner approved): a courier booking that was cancelled
  (`shipment.status = 'cancelled'`) does not count as shipped, for own and shared boxes. A
  cancelled order whose only shipments are cancelled bookings counts ₹0 goods.
- PROFIT_FORMULA header, developer docs (data model, orders) and merchant guide (Profit,
  Product payback) say so.

## Tests

- `packages/core/src/order/profit.test.ts`: cancelled unshipped → goods 0, fees and courier
  still counted; cancelled shipped → returns decide; normal order unchanged.
- `packages/core/src/order/profit-service.test.ts`: the same three cases against the database,
  plus only a cancelled booking → goods 0, and a shared box that counts until its booking is
  cancelled.
