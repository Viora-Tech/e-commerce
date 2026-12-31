# api-rs: Create shipment with parcels and scanned serials (31 Dec)

Branch `api-rs-courier-parcels` (from `origin/dev` 57025fe2b). Rust only, nothing live changes
(api-rs is off on live). Follows 2026-12-31-api-rs-courier-rest.md.

## What moved to Rust (`orders.createShipment`)

- **One named parcel** (`fulfillmentOrderId`): core `loadParcel` (with `rebookableParcels`, a
  packed parcel whose label was cancelled books again), `assertNotHeld` for that parcel only, the
  parcel's own value, location and insurance, and `fulfilParcelLines` (the parcel's unsent units
  packed, stock taken at its location).
- **A parcel part sent already**: `separateShippedUnits` splits the unsent units into their own
  parcel before the courier is asked (money shares cleared, timeline note), as TS does.
- **Several live parcels, none named**: the whole order books, the shipment carries no parcel.
- **Scanned serials** (new `courier_serials.rs`): `assertPackSerials` before the courier is asked
  (every `SerialError` refusal: 400 with `{ code, serial }`), `recordPackedSerials` once the lines
  are packed (each unit in the parcel that holds packed units without a serial, the booked parcel
  first; `packed` events; `linkReplacementUnits`). A live booking asked for again records its
  scans too.

## Before / after

| Case | Before | After |
|---|---|---|
| Whole order, one parcel, nothing packed | Rust | Rust (unchanged) |
| One named parcel | TS | **Rust** |
| Named parcel part packed (split first) | TS | **Rust** |
| Several live parcels, none named | TS | **Rust** |
| Packed parcel whose label was cancelled, booked again | TS | **Rust** |
| Scanned serials (booking, and a live booking asked again) | TS | **Rust** |
| Scan that is not plain ASCII, parcel or line id not lower case | TS | TS (unchanged) |
| `shipments.bulkBook` with a named parcel, a part-packed parcel or several parcels | TS | TS (unchanged) |
| `shipments.bulkBook` with the app on / several couriers / per-order picks (`splitBeforeBooking`, `parcelsToBook`, `bookSavedRoute`, `serialsForParcel`) | TS | TS (unchanged, not started) |
| Parcel going abroad (customs values), ShipGlobal, DHL Express, FedEx | TS | TS (unchanged, not started) |

## Proof (no real courier)

- `apps/api-rs/tools/courier_parcels_db/gen.ts` runs core `createShipmentForOrder` (this
  branch's TS, loaded through `preload.ts`) with the Delhivery adapter against the local courier
  fake on the scratch copy `commerce_courier_rest`, one rolled-back transaction per scenario, and
  records the setup SQL, the courier requests and answers, and a snapshot of every table the
  booking may write (order, lines, parcels, parcel lines, shipment, notes, stock, outbox, pickups,
  serial units and events, courier orders) before and after.
- `courier_parcels_fixtures.rs` (`parcels_on_a_scratch_database`, ignored without
  `API_RS_BOOK_TEST_DB`) runs the same setup, replays the answers to the Rust adapter, and compares
  the requests byte for byte (booking clock masked; Delhivery's item list as a set, as TS reads
  the lines with no ORDER BY) and every row added, changed or deleted (times and made ids masked).
- **30 scenarios**: 19 bookings (2 of them a live booking handed back, one with scans), 11
  refusals (held, cancelled parcel, nothing left, and 8 serial refusals: too many twice, unknown,
  wrong product, scanned for two items, written off, sold elsewhere, line not on the order).
- Mutation checks: dropping the `total_paise` reset in the split, and the booked-parcel-first
  order in `recordPackedSerials`, each made the test fail.

```
API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_courier_rest \
API_RS_BOOK_TEST_STORES=01a291d0-7db4-7741-8351-91fff6736828 \
  cargo test --bin api-rs scratch_database -- --ignored --test-threads=1
```

(`--test-threads=1`: both scratch tests set `API_RS_COURIER_FAKE`.) Regenerate the fixtures with
`bun --no-env-file --preload ./preload.ts ./gen.ts <scratch url>` with `PARCELS_WT` (this
checkout) and `PARCELS_SPA` (a checkout with node_modules) set.

## Not checked

- Bundles (a line made of other items) with serials: the code follows `serialLines`, no fixture.
- Two parcels at the same position (Postgres returns ties in any order, in TS too).
- Couriers other than Delhivery on these parcel paths (the booking body is the same code the
  earlier fixtures prove per courier).
