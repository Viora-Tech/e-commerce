# RapidShyp books the parcel's own weight, and says what to do when a shipment is already cancelled

**19 December 2026, on `dev`.** No migration. Only `packages/shipping-rapidshyp`.

## Bug 1: order 2614 was booked and charged at 3 kg instead of 1.08 kg

RapidShyp charged ₹685.72 against our ₹399. We had sent 1.08 kg, 56 x 48 x 2 cm. RapidShyp adds each
product to its own list (Settings > Product) the first time it is booked. Both products of 2614
were in that list at 1500 g, and the shipment weighed 3000 g. Order 2604 was also booked with
exactly what its entry held. So, as far as the panel shows, a new entry gets the whole parcel's
weight and the order weighs the sum of its entries. RapidShyp's docs do not say this.

### What changed

- **Each item carries its own weight and SKU** (`src/weight.ts`, `create_order` and the wrapper).
  `productWeight` (grams) shares the parcel's weight out by the variants' weights, so weight x
  units adds up to `packageDetails.packageWeight`, packing and box volume included. Uneven units
  leave it a few grams under, never over. A variant with no weight counts as the average of the
  others; with none known the split is even. Never 0.
- The variant's real SKU goes along when it has 3 to 200 characters. Old entries are filed under
  the title in capitals, so a real SKU makes a fresh entry with the right weight. A product with
  no usable SKU still meets its old entry. Core already passed `sku` and `unitWeightGrams`, so
  nothing changed for the other couriers.
- **The weight is checked before a courier is put on** (that is when the wallet is charged). Get
  Order Info's `applied_weight` is read. Clearly heavier: Update Order sets the package once and
  it is read again. Still heavier: the new order is cancelled on RapidShyp and the booking stops,
  naming both weights and what each product should weigh in RapidShyp > Settings > Product. An
  order that was already on RapidShyp is not cancelled by us; staff are told to.
- "Clearly heavier" is past the 500 g step the parcel is billed in, and more than 10% over. The
  parcel counts as the heavier of its weight and its box's volume (cm³ ÷ 5).
- The docs give no unit. A bare number is read as grams (their samples can only be grams). A small
  number that may be kilograms never stops a booking; it puts a line on the timeline.
- If the weight cannot be read, it books as before.
- **Seen only after the AWB** (`assign_awb`, the wrapper): a timeline line "RapidShyp booked 3 kg
  instead of 1.08 kg". Nothing is cancelled. The wrapper stays for bookings with no courier picked,
  because create_order often gives no shipment id and would leave orders there without a courier.

### Not proven without a real booking

- That RapidShyp uses `productWeight` for new entries, and for entries it already has.
- That `applied_weight` is filled in before an AWB exists, and that it is in grams.
- Whether Update Order can change the weight (it has been refused with HTTP 400 before).
- Product sizes are not sent: we hold the parcel's box, not each item's own size.
- `create_return` sends no item weight yet; check whether it adds products to the list the same way.

## Bug 2: cancelling a shipment already cancelled in RapidShyp's panel

AWB 90775800570 answered "Tracking data not found" and "Failure Response from BlueDart Tracking
Service", and staff were told to deallocate it again. For these answers the message now says: if
you already cancelled it in RapidShyp, choose "Already cancelled on the courier’s app" in the cancel
box; if not, deallocate it there and cancel again. It is still a refusal, because a live parcel
during a tracking outage gets the same answer. Other failures keep the old message.

## Checks

`bunx vitest run --maxWorkers=1` and `bun run typecheck` in `packages/shipping-rapidshyp`, biome on
the changed files. New tests: `test/applied-weight.test.ts`, and one cancel test in
`test/rapidshyp.test.ts`. No live call was made.
