# Profit counts orders that shipped and were then refunded as a loss

**8 December 2026, on `dev`.** No migration. No data changed on live.

Order #2367 (UnclePanda Remnant Tale, a Shopify import) went out by Delhivery and was then given
back as store credit. It was cancelled and marked refunded by hand. Its Profit card showed
₹11,778.81 profit at 100% margin. It had net sales of ₹11,778.81, goods ₹0 and courier ₹0.

## Root cause

1. **Goods.** `unitsBackInStock` only treated a cancelled order as shipped when it had a live
   `shipment` row. Imports that were fulfilled on Shopify have no shipment rows, so every unit
   counted as back in stock and goods were ₹0.
2. **Refunds.** Net sales read only our `refund` rows. They ignored Shopify's refunds
   (`import_meta.refundedPaise`) and orders marked `payment_status = 'refunded'` by hand. For
   #2367, ₹13,899 was taken, nothing was on record as refunded, and the full sale counted.
3. **Courier.** `profit-parcels` gives no estimate to any cancelled order, so a cancelled order
   that had shipped also lost its delivery cost.

## Rule now (Shopify-like)

- **Cancelled before anything shipped:** as before. No goods and no delivery. Net sales are what
  was taken less refunds. The fee the gateway kept still counts.
- **Shipped means one of two things:** a consignment that is not a cancelled booking (the order's
  own, or a shared box), or no consignment booked here but `order.fulfillment_status` is not
  `unfulfilled` (shipped outside the app). Imported cancelled orders have `fulfilled_quantity`
  filled in even when they never shipped, so `fulfillment_status` decides that case, not the
  line quantities.
- **Shipped, then cancelled or refunded:**
  - Goods are the units that went out (each line's `fulfilled_quantity`, or every unit when no
    line has one) less the units a return put back in stock (`return_request_line.restocked_quantity`).
  - Units still unpacked at the cancel were released back to stock and cost nothing.
  - A unit that came back but was not restocked counts as a loss.
  - Packing and courier count: the real charge, or the usual estimate when nothing was booked.
  - The fee the gateway kept counts.
- **Refunds** (`refundedOnRecord`, `order/profit.ts`) are our refund rows (not failed) plus
  `import_meta.refundedPaise`. When the order is `refunded` with less than that on record, all
  the money taken counts as refunded. A full refund gives net sales of 0, and a partial refund
  comes off by amount.

## Files

- `packages/core/src/order/profit.ts`: `unitsBackInStock` takes `shippedUnits`, and a new
  `refundedOnRecord` handles refunds. The PROFIT_FORMULA header is updated.
- `packages/core/src/order/profit-service.ts` (`profitFacts`) now reads `payment_status`,
  `fulfillment_status`, `import_meta.refundedPaise` and `fulfilled_quantity`. It works out which
  orders shipped before pricing parcels.
- `packages/core/src/order/profit-parcels.ts`: `OrderRow.shippedOut`. A cancelled order that
  shipped keeps its packing and delivery.

## Reports

The Profit reports (`api/services/reports/profit.ts`) and Product payback (`reports/payback.ts`)
already include cancelled orders, so these losses now show there with no change to those files.
Payback's "sold" units still leave cancelled orders out.

## Live impact (read-only check, 8 Dec)

- **#2367:** net sales go from ₹11,778.81 to ₹0 and goods from ₹0 to ₹10,796.77.
  - Delivery is now an estimated ₹347.39, the highest Delhivery charge to MH in 60 days.
  - Packing is ₹0 because the "Remnant Tale Crate" box has no cost set, and the order shows that.
  - The fee is ₹0 (the Shopify payment has fee 0).
  - Profit is about **−₹11,144.16** (was +₹11,778.81).
  - The unit was **not restocked**: there is no return request and no inventory adjustment for
    the variant since 15 Nov.
- **39 orders change net sales:**
  - 20 are cancelled: 19 Shopify imports that were refunded and never shipped, plus #2367. The
    19 used to show their whole sale as profit; now they show about 0.
  - 19 are not cancelled. Each has a Shopify refund (`import_meta.refundedPaise`) that was not
    taken off before (18 imports, plus #2117, which was taken over).
  - #2367 is the only order that is newly "shipped then cancelled". No order here cancelled a
    partly packed order that had a live booking.
- **All-time profit falls by about ₹1,90,084:**
  - net sales −₹1,78,940 (cancelled −₹1,37,410, others −₹41,530);
  - #2367's goods −₹10,797;
  - #2367's delivery −₹347.
  - The SQL estimate assumed 18% GST where the order saved none, so the real figure differs by a
    little.
- #2390 has a Shopify refund (₹14,860) larger than its total (₹539), so its net sales clamp to ₹0.

## Tests

- `profit.test.ts`: "shipped, then refunded or cancelled (#2367)".
- `profit-service.test.ts`: "shipped, then refunded (#2367)". It covers an import shipped then
  refunded by hand, a restocked return, an import still marked unfulfilled, a partly packed
  cancel, and a Shopify refund before import.
