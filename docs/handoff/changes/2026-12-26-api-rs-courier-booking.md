# api-rs: courier booking, couriers round 4 (unswept)

Branch rust-move. One `cargo check -j 1` was clean (one warning, since fixed). Nothing has been built or swept yet. The harness section is `PW_ONLY=couriers4`. It runs only when named, and should run alone because it books and packs fixture orders.

## What moved to Rust

- **Writes after a rollback** (`apps/api-rs/src/procs/after_rollback.rs`, plus about 10 lines in `main.rs`). This is the Rust version of TS `context.afterRollback`.
  - A handler registers statements: SQL text plus bound uuid and text values.
  - They run only when the call answers an error, or when its commit fails.
  - Each piece of work runs in a fresh pooled transaction with `app.store_id` set, the same as `withStore(db, storeId, fn)`.
  - Calls that register nothing behave exactly as before.
- **`orders.createShipment` books** (`courier_book.rs`, `createShipmentForOrder`):
  - It writes the shipment row, the swap and booking notes, today's courier pickup (Shiprocket), the packing, both recomputes and the tracking outbox event. Then it records "Booked shipment for #n".
  - When the courier refuses, the call answers 400 and the timeline note is written after the rollback. "AWB allocation failed" also adds the 24-hour mark.
- **`shipments.bulkBook`**, plain path only (`bulkCreateShipments`): one courier on, no per-order picks, no imported orders, no Delivery options app. Each order gets its own result.

## Safety

- Every hand-back is decided before any courier is asked.
- After the courier call, a hand-back becomes a 500 and the call rolls back, so TS never books a second time.
- When bulk booking, every order is checked first, then the courier is asked order by order.

## Still on TS (handed back before the courier)

- Booking one named parcel, scanned serials, part already packed, or more than one live parcel.
- Parcels going abroad, the Delivery options app, insured parcels, an order pushed to the courier earlier.
- These couriers: Blue Dart, DTDC, DHL Express, FedEx, RapidShyp, ShipGlobal.
- The `returns.reship` booking.
- The bulk path that compares rates or uses saved routes.

## TS bugs

- #1954: Create shipment can book at the courier and then fail (deposit balance due, sizes with a fraction, a waybill the store already has). The AWB stays live, with no record and no cancel. Rust hands these cases back, so it keeps TS's behaviour.
- Not filed, for the owner: the plain bulk path (`bulkCreateShipments`) writes no refusal note, while the rate-compare loop and Create shipment do (#2627's aim).
