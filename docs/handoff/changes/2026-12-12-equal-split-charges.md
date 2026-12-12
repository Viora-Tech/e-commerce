# Purchase charges: new split "Equally" (12 Dec 2026)

## What changed

Purchase charges (on a purchase order or an inbound shipment) have a sixth way to be split
across products: **Equally**. Every product line in scope gets the same share, whatever its
quantity or price (₹12,000 on 2 lines = ₹6,000 each). The line's share then spreads over its
units like any other charge. **By quantity** is unchanged: it gives every *unit* the same share.

- `packages/core/src/inventory/landed-cost.ts`: `SPLIT_METHODS` gains `equally` (after
  `by_quantity`). `basis('equally')` weighs every line 1, so `allocate` (largest remainder) gives
  the leftover paise one each to the earliest lines and the shares sum to the charge exactly.
  Negative charges (supplier credits) split the same way, negated. Free samples and unpaid
  replacements still take nothing. The zero-basis fallback can't trigger for it.
- `packages/db/src/purchasing-schema.ts`: `SPLIT_METHOD_VALUES` gains `equally`.
- Migration `0297_charge_split_equally.sql`: `purchase_charge.split_method` is text with a check
  constraint, so the check is dropped and re-added with `equally`. Additive, no rows change.
  Journal `when` 1798000000000 (after 0296).
- Admin: the charge dialog's **Split across products** select lists it automatically from
  `SPLIT_METHODS`; copy `chargesContent.methods.equally` in `apps/admin/src/data/purchasing.ts`
  ("Equally") and the Hindi overlay ("हर प्रोडक्ट पर बराबर").
- Recosting: no new code path. Charges are recosted through `computeLandedCosts` like every
  other method.
- Merchant guide: `stock/split-a-charge.mdx` (six splits, worked example row, a By quantity vs
  Equally note), plus the method lists in `free-samples.mdx` and `purchase-orders.mdx`. The
  "Split across products choices" screenshot caption now names Equally; the image itself needs
  retaking.

## Tests

`packages/core/src/inventory/landed-cost.test.ts`: equal split ignores quantity and price,
remainder paise go to the earliest lines and sum exactly (also for a credit), and a shipment
charge spreads equally across lines from two purchase orders while skipping a free sample. The
schema accepts `equally`.

## After release

Run `db:migrate` (0297) before using the new option, or saving a charge with it fails the check.
