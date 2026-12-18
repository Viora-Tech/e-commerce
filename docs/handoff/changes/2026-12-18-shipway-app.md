# Shipway courier app (18 Dec 2026)

Owner moving to Shipway (courier aggregator). New app `shipway`, built like RapidShyp, **off by
default** (a store installs it from Apps) and showing the **Untested** badge (no `tested` flag).
Shipway has **no test mode**: nothing here has called the real API; tests mock `fetch` only.

## What was built

- `packages/shipping-shipway`: adapter read from Shipway's Postman docs
  (apidocs.shipway.com, collection `14217096/TW74hQ7r`, downloaded 18 Dec).
  - Auth: HTTP Basic, account email + License Key (both from the app's Connect page, stored
    encrypted; License Key and webhook token are `secret` fields).
  - Rates: `GET getshipwaycarrierrates` → one `RateOption` per carrier (`serviceId` = Shipway
    `carrier_id`), weight in kg; no delivery days (null → merchant transit days).
  - Serviceability: `GET pincodeserviceable` (COD/prepaid per carrier).
  - Booking: `POST v2orders` with `warehouse_id` → AWB + public label link in one call.
    `order_weight` in GRAMS; `carrier_id` = the picked/saved route's carrier, empty lets Shipway
    pick. Order id = `courierOrderRef` (`2471`, `2471-1`, ...). An order created without an AWB
    is cancelled again (`Cancelorders`).
  - Pickup: `Createmanifest` then `createpickup` per carrier + payment type (`pickupPerParcel`).
  - Cancel: `POST Cancel/` by AWB (at the courier only for the couriers Shipway lists), then
    `Cancelorders` for the order (best-effort).
  - Returns: `Createreturns` with `return_warehouse_id` → reverse AWB (needs reverse
    auto-assignment on in Shipway). Reason: setting `returnReasonId`, else Shipway's "Others".
  - Tracking: `GET tracking` (100 AWBs per call, `trackMany`) + webhook. The webhook is unsigned,
    so our URL carries `?token=<webhook token>`; `parseWebhook` fails closed without one and
    core re-reads tracking for each AWB before applying anything.
- `WebhookRequest.query` (new, optional) in `@commerce/shipping`; the worker's
  `/webhooks/shipments/:provider/:storeId` route fills it from the URL. No other courier reads it.
- Delivery options: `shipway` is an aggregator (carrier names from its rate card); insurance rate
  `COURIER_INSURANCE.shipway` = 0.75% + GST, free up to ₹2,500 (new `freeUpToPaise`), marked an
  estimate; Insurance cover card knows Shipway (cap ₹50,000). Route/rule channel pickers offer
  "Shipway".
- Admin: `/apps/shipway` (Overview with capabilities, insurance info card, webhook URL card with a
  `?token=YOUR-WEBHOOK-TOKEN` placeholder) and `/apps/shipway/connect` (shared courier frame:
  guide, fields, warehouse dropdown after Test connection, Advanced base URL + webhook token).
  English + Hindi copy. `testShipwayConnection` procedure.
- Merchant guide: Shipway tab in `merchant-guide/apps/couriers.mdx`. Catalogue regenerated.

## Read from the docs vs guessed (marked GUESS in `mapping.ts`, `pickup.ts`, `shipway.ts`)

Guessed: rate API optional parameter names (`weight`, `length`, `breadth`, `height`,
`shipment_type`, `cummulativePrice`); that `order_total` is the COD amount Shipway collects; the
"order id already exists" wording (we retry on `already`/`duplicate`); `createpickup`'s success
shape and `pickup_id`; COD detection from GET Orders' `payment_method`; return refund fields
(`R`, `refund_payment_id` 5 store credits, empty `transfer_details`); that the rate card's
`carrier_id` is the id `v2orders` takes.

## Workspace link

`bun install` was not run. The lockfile and root `package.json` entries were added by hand, and the
symlinks bun would make were created by hand (`node_modules/@commerce/shipping-shipway` and
`packages/shipping-shipway/node_modules/*`). Run `bun install` once when convenient; it should
change nothing.

## Owner steps

1. Apps → install Shipway → Connect: Shipway email + License Key, Origin PIN, Test connection,
   pick the pickup warehouse, Save.
2. Advanced: set a Webhook token. Overview: copy the webhook URL, replace `YOUR-WEBHOOK-TOKEN`,
   paste into Shipway → Track → Tracking Webhooks.
3. In Shipway: turn on reverse auto-assignment (for return pickups).

## Check on the first real parcel

Rates match the Shipway panel (and whether `delivery_charge` includes GST/COD); booking with a
picked courier lands on that courier; label link opens; weight shows in grams correctly; COD
amount on the label; Create pickup succeeds and what it answers; cancel; a webhook push arrives
and updates the order; the insurance charge on the bill (free ≤ ₹2,500, ~0.75% + GST above).

Follow-up (18 Dec): rate asks send decimal kg first and retry once with whole kg rounded up
only if Shipway errors or gives no rate card (logs `weightForm` decimal/whole, check it on the
first real quote). Returns send payment_type from the original order (GET Orders by order
number, prepaid if not found) and refund_payment_id 6 (original method) for prepaid, 5 (store
credits) for COD, per the docs' two refund tables; transfer_details stays `{}` (docs: mandatory).
