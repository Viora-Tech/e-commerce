# api-rs: courier gaps, Create shipment with Delivery options and RapidShyp (30 Dec)

Branch `api-rs-courier-gaps` (from `origin/dev` bfb1c846a). Rust only, nothing live changes.

## What was still handing back

Almost every courier adapter method was already in Rust. What sent a normal Waimers booking back
to TS was the booking flow (`orders.createShipment`, `courier_book.rs`), not the adapters:

- the Delivery options app installed (Waimers has it), or a route saved on the order at checkout;
- an insured parcel (Waimers insures glass pads and dear orders);
- RapidShyp (its answer can carry `awbChangedFrom`).

## What moved to Rust

- `orders.createShipment` with the Delivery options app (core `createShipmentForOrder`):
  - the saved route for the order's only parcel (`deliveryForParcel`);
  - no service picked: `withPlainService` / `plainRowService` (the saved route on this courier,
    else the product rule's default route from `bookingContext` + `ruleDefaultRoute`, else the
    courier's own default);
  - `onRoute`, insured from the route (`delivery.insured`), the carrier from the route;
  - insurance cost on the shipment (`bookingInsurancePaise`, reusing the quote's
    `rowInsurance` / `parcelInsuranceFacts`);
  - the "Booked .. instead of the route chosen at checkout" note (`noteOffRoute`).
- RapidShyp booking: added to the couriers Rust books; its `awbChangedFrom` writes
  `noteAwbChanged` (author `system`).
- `ship_quotes_rate.rs`: `booking_rule_default`, `booking_insurance_price`,
  `delivery_config_value`, `insurance_facts` and `delivery_for_parcel` shared with booking.

## Before / after

Adapter methods (quote = quoteRate/quoteOptions, book = createShipment, label = getLabel, cancel,
track/trackMany, pickup = schedulePickup, NDR, return = createReturnPickup). "Rust" means the
adapter method exists in api-rs; "-" means the TS adapter has no such method either.

| Courier | quote | book | label | cancel | track | pickup | NDR | return | Booking flow before | Booking flow after |
|---|---|---|---|---|---|---|---|---|---|---|
| Delhivery | Rust | Rust | Rust | Rust | Rust | Rust | Rust | Rust | TS when app on / insured | **Rust** |
| Shiprocket | Rust | Rust | - | Rust | Rust | Rust | Rust | Rust | TS when app on / insured | **Rust** |
| RapidShyp | Rust | Rust | Rust | Rust | Rust | Rust | Rust | Rust | TS (always) | **Rust** |
| Shipway | Rust | Rust | - | Rust | Rust | Rust | - | Rust | TS when app on / insured | **Rust** |
| Xpressbees, Ekart, Shadowfax, India Post | Rust | Rust | - | Rust | Rust | - | some | some | TS when app on / insured | **Rust** |
| ShipGlobal | Rust | Rust | Rust | Rust | Rust | - | - | - | TS | TS (abroad only, saved orders) |
| Blue Dart, DTDC | - / - | Rust | - | Rust | Rust | Blue Dart | - | - | TS | TS (label PDF to store) |
| DHL Express, FedEx | Rust | Rust | - | Rust | Rust | - | - | - | TS | TS (documents to store, abroad) |

Manifest (`shipments.createManifest`) and pickups were already in Rust (couriers round 2).

## Proof (no real courier, ever)

- `apps/api-rs/tools/courier_book_fixtures/gen.ts` runs the TS adapters' `createShipment`
  against the local courier fake and writes `bookings.json` (every request, the fake's answer,
  the result) and `rules.json` (TS answers of `plainRowService`, booking's `rowInsurance`,
  `noteOffRoute`, `awbChangedNoteBody`).
- `apps/api-rs/src/procs/courier_book_fixtures.rs` replays those answers to the Rust adapters
  from a local server and checks method, host, path, query, headers and body byte for byte, and
  the result. 9 bookings: Delhivery Surface and Express COD insured, Shiprocket, RapidShyp
  (picked service, wrapper with no service, COD, order id taken, no AWB refusal), Shipway. Only
  the booking clock (`order_date`) is masked: its digits, not its format.
- `cargo test --bin api-rs`: 386 passed, 0 failed, 2 ignored.

## Still on TS

- Booking one named parcel, scanned serials, part already packed, more than one live parcel.
- Parcels abroad (customs values), an order pushed to the courier earlier.
- Blue Dart, DTDC, DHL Express, FedEx, ShipGlobal booking (label/documents to storage, saved
  orders).
- `shipments.bulkBook` with the Delivery options app on, several couriers or per-order picks
  (`bookSavedRoute`, rate comparison).
- `shipments.quote` still hands back only when a courier method is missing (none for the couriers
  above).

## Not checked

- No run against a database: the flow parts that read the order (`prepare`) are not covered by a
  test here; the `couriers4` parity section was not run (it needs both servers and the fixture
  DB). Worth adding a Delivery options + insured case to it.
- RapidShyp's AWB move at booking (`awbChangedFrom`) could not be made on the fake; only the note's
  words are proven.
- No TS type check of `gen.ts` (it is not in a tsconfig project).

## Follow-up (main session, 31 Dec)

- Xpressbees, Ekart, Shadowfax and India Post have no booking fixtures yet, so for them the Delivery options app, a saved route and an insured parcel still hand back to Next (`PROVEN_ROUTED` in `courier_book.rs`). Plain bookings with them stay in Rust as before. `cargo test --bin api-rs`: 386 passed.
