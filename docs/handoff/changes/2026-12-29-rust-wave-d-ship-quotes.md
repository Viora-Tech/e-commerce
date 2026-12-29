# Rust wave D: courier quotes and Delivery options reads in api-rs (29 Dec)

Branch `rs-d` (based on `rs-a2`'s c52e64cfc, which adds `ship_settings.rs` and
`Courier::list_pickup_locations`). New module `apps/api-rs/src/procs/ship_quotes.rs`, registered in
`procs/mod.rs` after `ship_settings`.

## Ported

- `shipments.prepare` (`ship_quotes_prep.rs`): `prepareShipments` + `savedCourierOrdersFor`
  (couriers, boxes, default box, pickup places, each order's open / rebookable parcels with weight,
  box and value, stock per line, saved courier orders without their fingerprint).
- `shipments.quote` (`ship_quotes_rate.rs`): `quoteShipments` with `compareCourierRates` (every
  service, single row, own accounts), Cheapest / Fastest / Recommended, `datedCourierRows`,
  refused-today marks, declared value, shipping insurance per row (`rowInsurance`,
  `insuranceQuote`), cover (`rowCover`), the checkout courier pick, four parcels at a time with the
  lost-service-list retry. Spends the `bulk` heavy budget first, as TS.
- `deliveryOptions.overview`, `deliveryOptions.status` (health read from checkout's Redis keys),
  `deliveryOptions.routeCatalogue`, `deliveryOptions.tryPin` (`ship_quotes_pin.rs`; engine trace).
- `store.estimateDelivery`.

The Delivery options engine is a copy of storefront-rs's (`sf_delivery/`, `sf_delivery_db.rs`), as
`sf_zone.rs` already is; no cross-crate dependency. `sf_zone::load_zones` became `pub(crate)`.

## Hands back to TS (before any write; all are reads)

- `shipments.quote` for an order with a route saved at checkout while the Delivery options app is
  on (`bookingContext` + `bookingPlan` and the rule pool are not ported). Checked before any courier
  is asked.
- Any courier adapter method api-rs has not ported (`CourierErr::Port`), anywhere.
- No Redis where TS reads Redis (health, answer cache, heavy budget).
- A store calendar that cannot give a date in `store.estimateDelivery`.
- Whatever `shipFromFor` hands back.

## Differences

- Time zones come from Postgres `pg_timezone_names` (api-rs has no chrono-tz).
- Try a PIN / Routes: a live courier answer that misses the 5 s deadline is dropped, where TS
  caches it in the background.
- `shipments.quote` reads the database for each parcel one after another, then asks the couriers.

## Checks

- `cargo check --tests`: clean for these files.
- `cargo test ship_quotes`: 15 passed (input checks, badges, refusal marks, insurance prices from
  the owner's real quotes, pincode words, quote cache key, merge of routes).
- Full `cargo test` for api-rs: 277 passed; 2 failed in files not touched here
  (`ai_client::stream_rounds_match_the_sdk`, `kit_writes_apps9::ab_maths`).
- No test against a database or a real courier (fakes only, none needed for the pure parts).
