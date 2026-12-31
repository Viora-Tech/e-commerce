# api-rs: bulk Create shipment with per-order picks (31 Dec)

Branch `api-rs-bulk-book` (from `origin/dev` a2c738562). Rust only, nothing live changes (api-rs
is off on live). Follows 2026-12-31-api-rs-courier-parcels.md.

## What moved to Rust (`shipments.bulkBook`)

The bulk ship drawer's booking (new `courier_bulk.rs`, the loop of api
`shipments-workspace.service.ts` `bookOrders` after the single-courier shortcut). What the drawer
sends (`bulkBookRequest`): every order with the courier picked for it (`courierOverrides`), its
service and the service's name, the parcel quoted (`parcelIds`) and `perOrder`. With a courier
picked TS reads no Delivery options route and compares no rates, so the drawer's bookings need
neither.

- **Several couriers, a courier per order**, with its service (`serviceOverrides`) and name
  (`serviceLabels`, trimmed as zod trims it).
- **Per-order values** (`bookingFor`): weight, box, COD or prepaid, insurance, the quoted charge,
  cash to collect for part of a parcel; batch weight / box / insurance under them.
- **Part of the parcel ships now** (`splitBeforeBooking` → `splitFulfillmentOrder`, as TS has it
  today: a pre-order parcel splits too, the rest keeps its status; customer told through
  `order.split`), and its refusals as the order's result ("Pick the parcel to ship part of.", too
  many, nothing left, ...).
- **A cart split across parcels at checkout** (`parcelsToBook`): each open parcel without a live
  label books on its own, each with its own scans (`serialsForParcel`); a live booking is handed
  back as booked; a held parcel is left out.
- **Scanned serials** per order (refusals are that order's result, the next order goes on).
- **A courier switched off or not installed** ("X is switched off or not connected. Pick another
  courier."), **no courier on** (412), **no shipping address** (last, in the order sent).
- **A courier's refusal**: its timeline note and (for "no tracking number") the 24-hour mark with
  the service tried, written in the call's own transaction as bulk does (`refusal_work` split out
  of `keep_refusal`, which still writes after the rollback for Create shipment).
- **Partial failures across orders**: like TS, one transaction and no savepoint per order. What an
  order wrote before it failed stays (a split before a courier refusal, `separateShippedUnits`, the
  refusal note) and the next order books. Proven with a refusal in the middle of four orders and
  a split followed by a refusal.
- **The order of the orders**: TS walks them in the order Postgres returns
  `loadOrderShippingContexts` (an IN list with no ORDER BY, so in practice index order, not the
  order sent). The very same SQL text is run here, so the same plan returns the same order; the
  fixtures send orders out of order and match.

How hand-backs stay safe: before the heavy budget and before any courier, every order is walked
once in a savepoint that is rolled back (the splits and every check, no courier). Any hand-back
there hands the whole call back to TS with nothing asked. After the first courier was asked a
hand-back becomes a 500, never a second booking (as courier_book.rs already did).

## Before / after

| Case | Before | After |
|---|---|---|
| `bulkBook`, one courier, nothing picked, app off (`bulkCreateShipments`) | Rust | Rust (unchanged) |
| `bulkBook` with a courier picked per order (the drawer), one or several couriers | TS | **Rust** |
| ... with the Delivery options app on (the pick wins over the route saved at checkout) | TS | **Rust** |
| ... one courier and only the pick, app on (TS skips its shortcut) | TS | **Rust** |
| ... with service and service name per order | TS | **Rust** |
| ... `perOrder` weight / box / payment / insurance / quoted charge / cash to collect | TS | **Rust** |
| ... with a quoted parcel (`parcelIds`) | TS | **Rust** |
| ... part of the parcel ships now (split first) | TS | **Rust** |
| ... a cart split at checkout (`parcelsToBook`, several labels per order) | TS | **Rust** |
| ... scanned serials, also per parcel (`serialsForParcel`) | TS | **Rust** |
| ... a courier switched off / not installed, no courier on, no address | TS | **Rust** |
| ... courier refusal (note + 24-hour mark), partial failures across orders | TS | **Rust** |
| An order with no courier picked: rate comparison (`compareCourierRates` + `chooseCourier`) or the Delivery options saved route (`bookSavedRoute`) | TS | TS (hands back) |
| One courier, only `courierOverrides`, app off (TS takes `bulkCreateShipments`) | TS | TS (hands back) |
| An imported order (`takeOverImportedForBooking`) | TS | TS (hands back) |
| An order without parcels, going abroad, or anything else Create shipment hands back | TS | TS (hands back, dry run) |
| Parcel going abroad (customs values), ShipGlobal, DHL Express, FedEx | TS | TS (another helper) |

## Proof (no real courier)

- `apps/api-rs/tools/courier_bulk_db/gen.ts` runs api `bulkBookShipments` (this branch's TS,
  loaded through `../courier_parcels_db/preload.ts`) with the store's own couriers saved by the
  setup (`store.shipping` + installed apps: Delhivery, Xpressbees, RapidShyp) against the local
  courier fake on the scratch copy `commerce_bulk_book`, one rolled-back transaction per
  scenario, and records the setup SQL, the courier requests and answers, a snapshot of every
  table the bookings may write for orders #59, #72, #73, #69, #64, #1 (orders, lines, parcels,
  parcel lines, shipments, notes, stock, outbox, pickups, serial units and events, courier orders,
  courier refusals, app activity) before and after, and the results.
- `courier_bulk_fixtures.rs` (`bulk_on_a_scratch_database`, ignored without
  `API_RS_BOOK_TEST_DB`) runs the same setup, replays the answers, runs `courier_bulk::run`, and
  compares the requests byte for byte (booking clock masked; the item lists as sets, since TS
  reads the lines with no ORDER BY), the results as JSON text with key order (made ids numbered
  alike), and every row added, changed or deleted.
- **23 scenarios**: 15 bulk answers compared row by row (two couriers; four orders with a refusal
  second; Xpressbees refusal with service and name; switched off and not installed; service,
  weight, box, prepaid, quoted charge; split with cash to collect and the customer told; three
  split refusals; split then refusal; serials with one refused; cart split with per-parcel scans
  on RapidShyp; cart split with one parcel live and one held; live booking + held + no address;
  a live Xpressbees booking asked again with RapidShyp picked, whose app activity goes to
  Xpressbees; Delivery options on with one courier and only the pick; Delivery options on with a
  Delhivery route saved at checkout and Xpressbees picked), 1 thrown error (no courier on), 7
  hand-backs that must send no courier request (no courier picked, one courier and only the pick,
  the same with the app installed but no option on, a saved route with no courier picked, third
  order has no parcels, an imported order, last order abroad). gen.ts checks after each setup
  that TS itself sees the app on or off as the scenario says.
- Mutation checks, each made the test fail: dropping the refusal note, skipping the dry run, a
  changed split note, walking the orders in the order sent, not splitting scans per parcel, the
  live booking's app activity put on the picked courier, ignoring the app in the one-courier
  shortcut, dropping the shortcut's "nothing else picked" test.

```
API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_bulk_book \
  cargo test --bin api-rs bulk_on_a_scratch_database -- --ignored --test-threads=1
```

Regenerate with `bun --no-env-file --preload <checkout>/apps/api-rs/tools/courier_parcels_db/preload.ts
./gen.ts <scratch url>` from a copy of this folder in a checkout with node_modules, with
`PARCELS_WT` (this checkout), `PARCELS_SPA` (that checkout) and `BULK_OUT` (where to write) set.
The scratch database is a `pg_dump` copy of the local `commerce`; it was dropped afterwards, so
make a new one (`commerce_bulk_book`) before running.

## Found in TS (not changed)

- A database error on one order inside the bulk loop (for example two Delhivery parcels of one
  cart split getting the fake's one waybill, a unique-index clash) is caught per order, the
  transaction is aborted, and every later order and the commit fail quietly: TS answers results
  that may say `ok: true` for bookings whose rows were rolled back (the AWBs stay with the
  courier). api-rs answers a 500 there (also rolled back). Neither is right; worth a TS issue.

## Not checked

- Rate comparison and the saved Delivery options route in bulk (they hand back).
- A courier adapter method not ported failing after an earlier order was booked: answered with a
  "book this order on its own" message, as the plain bulk path already does (no fixture).
- Bundles with serials across parcels (follows `serialLines`, no fixture).
- Couriers other than Delhivery, Xpressbees and RapidShyp in bulk (the booking itself is the
  proven Create shipment code per courier).
- The heavy budget and the audit row (`record_change`) are skipped by the scratch test.
