# api-rs: courier booking, the rest (31 Dec)

Branch `api-rs-courier-rest` (from `origin/dev` f02b47b64). Rust only, nothing live changes
(api-rs is off on live). Follows 2026-12-30-api-rs-courier-gaps.md.

## What moved to Rust

- **Xpressbees, Ekart, Shadowfax, India Post** with the Delivery options app, a route saved at
  checkout or an insured parcel: proven by fixtures, added to `PROVEN_ROUTED`.
- **Blue Dart and DTDC** booking (`orders.createShipment`, and the plain `shipments.bulkBook`
  path, which uses the same booking): added to `BOOKABLE` and `PROVEN_ROUTED`. The label PDF the
  courier hands back (`labelDocument`) is kept as core `storeShippingLabel` keeps it:
  `stores/<store>/private/shipping-labels/<shipment>.pdf` in the store's document storage
  (`storage.rs` `provider_for`, as `documentStorage` resolves it), then the shipment's
  `label_url` becomes `/api/shipments/<id>/label`. Only when the answer has no label link. A
  storage failure leaves the link empty and the booking stands (TS catches it too). A store on
  local storage hands Blue Dart and DTDC back before the courier is asked (TS writes its own
  folder there).

## Before / after (the booking flow, `courier_book.rs`)

| Courier | Before | After |
|---|---|---|
| Delhivery, Shiprocket, RapidShyp, Shipway | Rust (app on, saved route, insured too) | Rust (unchanged) |
| Xpressbees, Ekart, Shadowfax, India Post | Rust plain; TS with app on / saved route / insured | **Rust in all three cases** |
| Blue Dart, DTDC | TS (label PDF to store) | **Rust** (label stored); TS when the store is on local storage |
| ShipGlobal | TS (saved orders, abroad only) | TS (unchanged) |
| DHL Express, FedEx | TS (documents, abroad) | TS (unchanged) |
| Parcel going abroad (customs values) | TS | TS (unchanged) |
| Order pushed to the courier earlier | TS | TS (unchanged) |
| `shipments.bulkBook` with the app on / several couriers / per-order picks | TS | TS (unchanged) |
| One named parcel, scanned serials, part packed, several live parcels | TS | TS (unchanged) |

## Proof (no real courier, no real bucket)

- `tools/courier_book_fixtures/gen.ts` ran the TS adapters against the local courier fake:
  `bookings.json` now has **49** bookings (was 9): Xpressbees 7, Ekart 6, Shadowfax 6, India Post
  6, Blue Dart 8, DTDC 7 (plain, on a route with a service named, COD + insured, every refusal
  the fakes know: no AWB, HTTP 400/500, failure inside a 200, token refused once, no label, label
  as JSON / as bytes, COD off, bad article number). Label PDFs are compared byte for byte
  (base64). `rules.json`: plainRowService 40 rows (was 10), booking insurance 17 (was 8),
  off-route note 6 (was 3), and new **provider facts** (14 configs): what Create shipment reads off
  a provider (`PlainCourier` id/label/default service/services, pickup name, `cancelSavedOrder`),
  compared with the Rust factory's provider (`provider_facts_match_ts`).
- The replay now lets requests to the same endpoint sent at once swap places (India Post looks
  up both PIN codes with `Promise.all` / `tokio::join!`); every request must still match one TS
  sent. Masked clocks: `order_date` as before, and Blue Dart's `PickupDate` digits and the
  `CreditReferenceNo` suffix (base-36 time); shapes and the order number stay checked.
- **Scratch database test** (`create_shipment_on_a_scratch_database`, `#[ignore]`): on
  `commerce_courier_rest`, a `pg_dump` copy of the local `commerce` (read only from `commerce`;
  no migration run), connected as `app` with row security, one transaction rolled back:
  Blue Dart on local storage hands back without asking Blue Dart; a parcel abroad hands back
  without asking the courier; Xpressbees with the Delivery options app on, a saved Air route and
  `insured` books (route's service sent, shipment insured, carrier and service label from the
  route, every line packed, parcel fulfilled; a second call returns the live shipment without a
  courier call); Blue Dart with a local stand-in S3 puts the label's exact bytes at the right key
  with `application/pdf` and links `/api/shipments/<id>/label`, and with the stand-in answering
  500 the booking stands with no link. Run:
  `API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_courier_rest API_RS_BOOK_TEST_STORES=<store id> cargo test --bin api-rs scratch_database -- --ignored`
  (run it alone: it sets process env vars).
- `cargo test --bin api-rs`: 387 passed, 0 failed, 3 ignored (was 386 / 2).

## Still on TS, and why

- **ShipGlobal**: books only abroad (customs values not ported) and keeps saved orders
  (`bookWithMemory` / `courier_saved_order`, written beside the transaction with `commitBeside`).
- **DHL Express, FedEx**: abroad only, and their documents are joined into one PDF with pdf-lib
  (`shipmentDocumentsAsLabel`); a Rust join cannot be shown equal to it.
- **Abroad** in general: `customsValues` (invoice goods, future invoice, currency) not ported.
- **Order pushed earlier**, `shipments.bulkBook` beyond the plain path (`splitBeforeBooking`,
  `parcelsToBook`, `bookSavedRoute`, live rate comparison), **named parcel / serials / part
  packed / several live parcels** (`fulfilParcelLines`, `serialsForParcel`,
  `separateShippedUnits`): not ported; none could be proven equal tonight.

## Not checked

- The `couriers4` parity section (both servers + fixture DB) was not run.
- The S3 stand-in does not check the SigV4 signature (the signing code is the one
  `purchaseDocuments.upload` already uses); R2 storage not exercised.
- Blue Dart's pickup-slot day (14:00 IST cut-off) is masked in the fixtures, so only its format
  is compared there.
- Insurance cost for the six couriers added here is null in TS and Rust alike (no published
  rate for them); a merchant insurance setting for them was not tried.
- No TS type check of `gen.ts` (not in a tsconfig project).
