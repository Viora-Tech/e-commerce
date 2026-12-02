# Courier re-charges: billed charge, weight disputes, wallet import (2 Dec 2026)

Goal (owner): when a courier later charges a parcel differently from the booking (re-weighed
higher, zone or mode change, extra services), Koomerce picks it up, profit uses it, and the
merchant sees it to raise weight disputes. Evidence: Delhivery waybill 36079910015466 booked
1.47 kg, charged 4.06 kg, +Rs 507 on 2 Dec; Protect also took more than recorded.

Committed straight to `dev` (no branch). Not released, not deployed, live DB untouched.

## Schema: migration 0287_shipment_billed_charge

Nullable columns on `shipment` (RLS already on the table) and a partial index
`shipment_store_billed (store_id, billed_at) where billed_charge_paise is not null`:
`booked_charge_paise`, `booked_insurance_paise`, `billed_charge_paise`,
`billed_insurance_paise`, `charged_weight_grams`, `billed_at`, `billed_zone`, `billed_mode`,
`billed_source` ('api' | 'import'), `charge_history` jsonb (each charge / refund, deduped by
the courier's transaction id, max 40). Journal `when` 1797100000000 (after 0286). If another
branch lands a migration first, renumber per koomerce-release-flow.

## Core (`packages/core/src/shipping/`)

- `billed-charges.ts`: `applyBilledCharges` records a bill: `courier_charge_paise` and
  `insurance_paise` become the billed amounts (profit already reads those, and already skips
  cancelled shipments), the previous values go to `booked_*` once. The first booked value is the
  courier's own first charge when the bill shows it (Delhivery's Manifested debit), else the
  stored charge. The bill replaces a typed charge (the typed one stays in `booked_charge_paise`).
  Re-applying the same bill is a no-op. `syncBilledCharges` (sweep): couriers with
  `billedCharges`, 3 h after booking then daily for 30 days, batches of 20.
- `actual-charge.ts`: skips couriers that have `billedCharges` (no double asks).
- `courier-bill/`: `xlsx.ts` (small .xlsx reader on fflate), `delhivery-wallet.ts` (Delhivery
  wallet export), `simple-bill.ts` (any courier: AWB, Amount, Charged weight (kg or g), Date
  columns), `import.ts` (`importCourierBill`).
- `recharge.ts` (`rechargeOf`: recharged = billed - booked >= Rs 1, or charged weight > sent +
  50 g) and `weight-disputes.ts` (`listWeightDisputes`, `productRecharges`: 2+ in 60 days warns).

## Couriers

- `ShippingProvider.billedCharges?(refs)` (new, optional; type `BilledCharge` in
  `packages/shipping/src/billed.ts`).
- Shiprocket: implemented (`packages/shipping-shiprocket/src/billed.ts`). GET
  `/shipments/{id}` -> `data.order_id`, GET `/orders/show/{order_id}` -> `data.awb_data`
  (`charged_weight`) and `awb_data.charges` (`zone`, `cod_charges`, `freight_charges`,
  `applied_weight_amount`, `charged_weight`, `charged_weight_amount`,
  `applied_weight_amount_rto`, `charged_weight_amount_rto`). Field names confirmed in
  Shiprocket's official Postman collection (apidocs.shiprocket.in, "Get Specific Order
  Details"), but its example has every value empty: kg and rupees are read from the names, and
  `charged_weight_amount` is taken as the full freight at the charged weight (not the excess).
  Check on the first live re-weigh. `GET /billing/discrepancy` exists but its example is an
  empty list, so it is not read.
- Delhivery: its B2C API has no billed charge or charged weight call (the repo's Delhivery
  client only has the pre-booking Invoice charges API), so: import of the wallet export.
- RapidShyp: no API (see 2026-12-02-courier-actual-charge.md). Import a simple bill sheet.
- Xpressbees, Ekart, DTDC, Shadowfax, Blue Dart, FedEx, DHL Express, India Post, ShipGlobal:
  nothing in their packages shows a post-booking billed charge or charged weight; not
  implemented (no guessed fields). The simple bill import works for all of them.

## Delhivery wallet export, as read from the owner's file (Nov 2026)

Sheets Deductions / Refunds / AWB Deductions / AWB Refunds (duplicates, deduped by Txn ID).
Columns: Date & Time (IST text), Miles (Rs), AWB, Txn ID, Type (debit/credit), Description
(JSON: `st`, `cgm`, `md`, `zn`; or `notes: "Protect VAS Deduction"`). Freight = debits minus
refunds; when the export starts after the booking debit, the first refund stands for it.
"Claim settled - CMS" credits are not freight; account-wide VAS rows (no AWB) match nothing.
On the owner's file: 174 AWBs, 23 charged more than their first charge (Rs 2,512.87 in all).

## API (`packages/api/src/routers/shipments-charges.ts`, spread into `shipments`)

`shipments.weightDisputes` (ORDERS_READ), `shipments.productRecharges` (ORDERS_READ),
`shipments.importCourierBill` (ORDERS_WRITE; base64 .xlsx/.csv, 8 MB cap). `shipments.get`
and the order's shipment now carry `recharge` and the new columns. MCP action docs regenerated.

## Admin

- Shipment details (order page panel, Shipments drawer): `shipment-recharge-note.tsx` warning
  "Courier charged 4.06 kg, you sent 1.47 kg · +Rs 506.51", booked vs billed, when, zone/mode.
- Orders › Shipments › Weight disputes (`/orders/shipments/weight-disputes`,
  `weight-disputes-page.tsx`): ResourceTable of re-charged parcels (order, AWB, courier, sent
  -> charged, extra, charged on), courier filter, search, tick rows -> Copy AWBs, Import
  courier bill. Linked from a header button on Shipments.
- Delhivery app Overview: "Courier bill" card with Import and a link to Weight disputes.
- Product page: `product-recharge-warning.tsx` under the product banner.
- Copy `data/courier-recharges.ts` + Hindi `data/hi/courier-recharges.ts`.

## Checks run

- core: `courier-bill/courier-bill.test.ts` (10, pure), `billed-charges.test.ts` (5, database),
  `actual-charge.test.ts` (5) pass. shiprocket vitest 61 pass (3 new). admin
  `shipment-recharge-note.test.tsx` (2), `i18n.test.ts` and shipments bulk actions pass.
- typecheck clean: shipping, shipping-shiprocket, db, core, api, worker, admin.
- `lint:components`: no findings in the touched files (product-form.tsx is at 500 lines; one
  blank line removed to fit).
- Sweeps: no findings for these files; domain-errors, router-permissions, router-magic-limits,
  service-layer, file-size and source-of-truth-header already fail on dev for other files.

## Left / unsure

- Shiprocket field meanings unconfirmed live (see above).
- After release, the owner imports the Nov wallet export on live from Weight disputes (or the
  Delhivery app) to backfill.
- Not done: Delhivery's other export formats (B2B, monthly invoice PDF); a per-AWB dispute
  status column (raised / won / lost).
