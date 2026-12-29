# Rust admin API, wave A2: shipping/store settings leftovers (29 Dec)

New api-rs modules `apps/api-rs/src/procs/ship_settings.rs` and `leftovers6.rs` (registered in procs/mod.rs).

## Fully ported
- `store.testRapidshypConnection`, `store.testShipwayConnection`: the shared courier test (kit_writes_store2) now adds the courier's `listPickupLocations` to a passing test, as TS does. New trait method `Courier::list_pickup_locations` (courier_core), implemented for RapidShyp (`fetch_pickup_location`) and Shipway (`/getwarehouses`).
- `store.testDecentroConnection`: saved key set + masked fields, `validateConfig`, one status call for a made-up reference (`DECENTRO_BASE_URL` for fakes), TS's answers; `payments-test-connection` rate limit.
- `shipments.reship`: lost-parcel checks, units leave stock (`adjustStock`, reason other), `reshipped_at`, timeline note, order status recompute; stock errors → PRECONDITION_FAILED.
- `deliveryOptions.ruleSuggestions`: shipping profiles → suggested rules (pure), logged like TS.

## Refusals in Rust, real work hands back
- `storeData.deleteStore`: owner / platform store / typed name checks (heavy `storeData` budget counted on a refusal); deleting the store hands back (files in storage and the local folder).
- `customers.sendEmail`: NOT_FOUND / no email; the send hands back.
- `giftCards.resend`: not found / code gone / no address answer; any send (or a `to`) hands back.

## Not routed (TS answers whole)
`aftercare.get/createClaim/createClaims/offer/sendNewItem`, `customerPrivacy.export`, `purchaseDocuments.read/upload`, `deliveryOptions.overview/status/routeCatalogue/tryPin`, `shipments.prepare/quote/importCourierBill`, `store.estimateDelivery/verifyStorage/testStorageConnection/updatePayments`. Reasons are in the module docs.

## Checks
`cargo check` clean (no new warnings). `cargo test ship_settings`, `leftovers6`, `courier_` pass. Full `cargo test`: 262 passed, 2 failed in files this change does not touch (`ai_client::stream_rounds_match_the_sdk`, `kit_writes_apps9::ab_maths`).
