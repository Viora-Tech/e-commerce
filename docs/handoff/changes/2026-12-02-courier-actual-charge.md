# Courier charge read back after booking (2 Dec 2026)

Goal: the order's Profit card should get the courier's real charge without the owner typing it,
for couriers whose quote is not their bill (`quoteIsCharge: false`: RapidShyp and Shiprocket).

## RapidShyp: no API gives the billed charge

Checked every page in docs.rapidshyp.com's sitemap (2 Dec 2026):

- Get Order Info (`GET /rapidshyp/apis/v1/get_orders_info`): `shipment_lines[]` has
  `shipping_charges`, `cod_charges`, `gift_wrap_charges`, `transaction_fee`, and the order has
  `order_shipping_charges`. These are the order's own amounts, the ones we send in Create Order
  (`packages/shipping-rapidshyp/src/amounts.ts`), not what RapidShyp bills. No freight field.
- GET Shipment Details (`GET /session/shipment/fetch_shipment_details_with_shipmetId`): a panel
  endpoint called with the dashboard's `authorization: Bearer <login token>`, not the API key we
  hold. Its record has `shipping_charges` (the order's), `insurance_charges`, `applied_weight`,
  but no freight or billed amount either.
- Track Order, Assign AWB, Wrapper, Approve Order, Schedule Pickup: no charge fields.

So nothing is implemented for RapidShyp (no fake value). The merchant still types RapidShyp's
wallet figure in Profit > Courier charge. Worth asking RapidShyp support for a billing or
shipment charges API. Noted in `packages/shipping-rapidshyp/src/rapidshyp.ts` ("NOT IMPLEMENTED").

## Shiprocket: implemented

Shiprocket already reads `/orders/show/{order_id}` right after the AWB (`bookedCharge`), but
often has no freight yet at that moment, so the charge stayed empty. It now has a read-back:

- `ShippingProvider.actualCharge?(ref)` (new optional method, `packages/shipping/src/types.ts`):
  billed charge in paise, or null while not priced. Throws on a failed call.
- `ShiprocketProvider.actualCharge` (`packages/shipping-shiprocket/src/booked.ts`,
  `actualChargeOf`): `GET /shipments/{providerRef}` gives `data.order_id`, then
  `GET /orders/show/{order_id}` and the same `chargeOf` as at booking (freight, else
  applied-weight amount, plus COD charges). Both endpoints and fields are in Shiprocket's
  official API collection; not yet seen on a live account.

## The sweep

- Core `syncActualCharges` (`packages/core/src/shipping/actual-charge.ts`): per store, shipments
  on couriers with `actualCharge`, `courier_charge_paise IS NULL`, not cancelled, booked 3 h to
  7 days ago. Each is asked in the run that falls in the hour after 3 h, 27 h, 51 h ... from
  booking (`dueForChargeAsk`), so about 7 asks at most, then it stops. No state column: a run the
  worker misses skips that day's ask.
- Worker `courier-charges` sweep (`apps/worker/src/courier-charges.ts`), hourly, registered in
  `apps/worker/src/index.ts`. Stores come from `storesWithOrderPushCouriers` (Shiprocket or
  RapidShyp enabled), so no new SECURITY DEFINER function and no migration.
- A typed charge is never replaced: `setCourierCharge` writes a number (0 included), and the
  sweep only touches rows still null, checked again in the UPDATE's WHERE, so a charge typed
  while the courier is being asked wins. No flag column was needed. A charge the merchant
  cleared (null) can be filled by a later ask within the 7 days.
- No order timeline note: neither the booking nor the manual save writes one for a charge.

## Checks

- `packages/core/src/shipping/actual-charge.test.ts` (database, fake couriers): fills an empty
  charge; never replaces a typed charge, before or during the ask; asks only on its days and
  stops after 7 days; skips cancelled; leaves RapidShyp and Delhivery rows alone; an unpriced or
  failed ask leaves the charge empty. 5 passed.
- `packages/shipping-shiprocket` vitest (58 passed, 3 new for `actualCharge` with a mocked
  fetch); `packages/shipping-rapidshyp` vitest (99 passed, comment change only).
- tsc: `packages/shipping`, `packages/shipping-shiprocket` clean. `packages/core` and
  `apps/worker` report only the existing `@commerce/plugin-social` "cannot find module" errors
  from this worktree's older node_modules, nothing in these files.
- `scripts/sweeps/service-layer.test.ts`: new allow-list entry for `courier-charges.ts`. The
  sweep already fails on dev for ~40 unrelated files and one stale gst-invoices entry; this
  file is in neither list.
- Docs: `worker-and-jobs.mdx` lists the new sweep.
