# Profit: delivery abroad uses the ShipGlobal quote, not the ₹100 default (order #2575)

## Bug

Order #2575 (Waimers, to GB BD9 4LT, ShipGlobal Premium, quoted ₹4,040 before GST) showed
"Delivery · estimated −₹100" on the Profit card.

## Root cause

Abroad checkout prices a "Calculated by courier" rate and saves the picked service on the order
as `order.shipping.courier` (`courierCostPaise`, before the handling fee). Profit's step 0 only
read the Delivery options route quote (`order.shipping.delivery`), so an abroad order had no
quote. Step 1 is keyed by Indian state, and the UK address has no matching state rate, so it fell
to the store's ₹100 default per parcel. The same happened after booking when the charge was
unknown: the bulk Shipments booking path books courier-pick orders without passing the quote, so
the shipment's `courier_charge_paise` stays empty and the estimate again fell to ₹100.

A second, smaller fault: real charges abroad were keyed by `address.state_code` like Indian ones,
so a region abroad with the same code as an Indian state (US `MN` vs Manipur) could set the
"highest charge to this state" for Indian orders.

## Change

`packages/core/src/order/profit-estimates.ts`, `profit-parcels.ts`, `profit.ts`:

- Abroad (address country not IN), delivery per parcel is, in order: the real courier charge;
  else the courier pick's checkout quote (also for a consignment booked with that app whose charge
  is not known yet); else the highest real charge in 60 days by that courier to that country, any
  courier to that country, that courier anywhere abroad, any courier anywhere abroad; else the
  store default, now flagged `courierDefaultAbroad` with its own note on the Profit card.
- Real charges abroad are keyed by country only; Indian state keys take only Indian addresses.
- India is unchanged (Delivery options quote, state rates, default).
- Admin Profit card: new note `courierDefaultAbroad` (English and Hindi); the courierEstimated
  note says "state or country".

## Tests

- `packages/core/src/order/profit-estimates.test.ts`: 11 new abroad cases.
- `packages/core/src/order/profit-service.test.ts`: 3 new database cases (quote not booked,
  booked without charge then real charge, country history and flagged default, India untouched).
- `packages/core/src/order/profit.test.ts`: flags shape updated.

## After release

Profit is computed on read (no stored profit), so no recompute or backfill is needed. #2575
will show the courier quote saved on the order at checkout, `shipping.courier.courierCostPaise`.
It was placed before the billed-weight fix (2026-12-12-international-quote-billed-weight.md), so
that saved quote is most likely ₹3,381 (priced at 4.5 kg), not ShipGlobal's ₹4,040 bill. It
becomes the real figure when the shipment is booked from the Create shipment drawer (the quote
shown there is saved as the charge) or when the charge is typed in the Profit card. Not checked
against the live row (no live DB access in this change).

## Not changed (follow-up)

`shipments-workspace.service.ts` bulk booking of a courier-pick order sends no `serviceId` or
`quotedChargePaise` (only with a merchant override), so ShipGlobal books its default service and
no charge is saved. Worth a separate fix.
