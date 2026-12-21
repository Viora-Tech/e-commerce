# Serial numbers

Approved by the owner on 19 Dec 2026. Every unit of a chosen product carries its own serial
number: scanned in with a purchase order, scanned again when packed, and looked up for a
replacement.

Figma (file `YmMNC5JOimqg61sI0eFI5a`): app screens `1376:9384`, admin screens `1376:9769`.

## Rules the owner approved

1. Serials are switched on per product (mice, keyboards). Off by default; other products behave
   exactly as they do today.
2. Packing without a serial warns, and still lets staff ship.
3. Units already in stock show as "Missing serials" and can be scanned at any time.
4. In a warranty claim, the customer's serial is checked against the unit we sent them.

## Stock counts stay the truth

A serial never changes a stock count, a cost or an order status by itself. Receiving and packing
change stock as they do today, and the serials are recorded beside them in the same transaction.
Missing serials = on hand minus serials in stock, never below 0.

## Data (migration 0310, additive)

- `product.track_serials` boolean, not null, default false.
- `serial_unit`: id, store_id, variant_id, serial (as scanned), serial_key (trimmed, upper case,
  no spaces), status, location_id, purchase_order_line_id, purchase_order_receipt_id, order_id,
  order_line_id, return_request_id, sold_at, replaced_by_id, created_at, updated_at.
  Unique on (store_id, variant_id, serial_key); index on (store_id, serial_key).
- `serial_event`: id, store_id, serial_unit_id, kind, order_id, purchase_order_id,
  return_request_id, author, created_at. Append only: "Life of this unit".
- Status: `in_stock`, `sold` (shown as "With customer"), `returned`, `replaced`, `written_off`.
- Both tables carry `store_id` and row level security. Ids from `newId()`.
- Two brands can use the same serial, so a look-up can give more than one unit.

## Our own numbers and stickers (migration 0316, additive)

For products with the same barcode on every box. Design: Figma section 1384:6886.

- `serial_batch`: one press of "Make and print" (request id, prefix, sticker size, paper). The
  newest one is how the shop printed last. `serial_number`: every number ever made, unique per
  store. Rows are never deleted, so a removed serial's number does not come back.
- `core/src/serials/numbers.ts` picks the numbers inside the transaction, under a lock per store,
  and skips any serial the store already has. The same request id returns the same numbers.
- Units in stock get their serial at once. For a purchase order line the numbers wait until it is
  received and go in as ordinary serials; those not used wait for the next delivery.
- `numbering` (`numbering.ts`) is how a product got its last serials, made or scanned. The screens
  show that button first; a product with no serials yet shows both.
- `packages/invoices/src/stickers`: all measures in printer dots (203 dpi, 8 per mm). Code 128, bars
  of at least 2 dots, 10 bars of white on each side. A number that does not fit is refused.

## Scanning a new code in the app (migration 0318, additive)

- `inventory.saveScannedCode` puts a code no product has on a variant, and can add units with it.
- `serials.addWithStock` puts scanned units on record. With `newStock` the count goes up by exactly
  the accepted serials, in one transaction. This is the one place serials and stock move together.
- `stock_request` keeps each request id with its answer. The same id again gives that answer and
  changes nothing (`core/src/inventory/stock-request.ts`).

## What moves a unit

| When | Unit becomes |
|---|---|
| Received with a purchase order, or added by hand / imported | `in_stock` |
| Packed into an order | `sold`, with the order line and date |
| Shipment cancelled or items unpacked before the courier has them | `in_stock` |
| Return received and put back in stock | `in_stock` |
| Return received, not put back in stock | `returned` |
| Replacement sent for it | `replaced`, with `replaced_by_id` set once the new unit is packed |
| Removed by staff (lost, damaged) | `written_off` |

- Selling a unit whose status is not `in_stock`, or of another product, is refused with a plain
  message naming what was scanned and what the order needs.
- The same serial twice in one receipt, or already in stock, is refused for that serial only.
- More serials than accepted units is refused; fewer is allowed and counts as missing.
- A retry with the same serials does not add them twice.

## Warranty

Days left come from the existing warranty rules (`packages/core/src/returns/warranty-rules.ts`)
and the same start date that claims use. No second copy of the rule. Not sold yet: "Starts when
sold". No warranty set for the product: say so, never guess.

A claim shows one of: the serial matches the unit sent with this order; it belongs to another
order (named); it is not one of ours; no serial was recorded when it was packed. It informs
staff, and never rejects a claim by itself.

## Build order

1. Database, core and API, with tests.
2. Admin: Stock › Serial numbers, unit page, Receive items, product switch, packing, claim check.
3. App: scan into stock, pack, wrong unit, look up. The app scanner also reads a typed serial.

Not in this build: customer-facing serial look-up, and sharing the serial list with brands
(Export gives a file for that).
