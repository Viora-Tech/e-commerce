# api-rs: couriers round 3 (unswept)

Branch `rust-move` only. Rust stays off live; TS answers everything it does not match.

Written in bulk; `cargo check` clean, `lint:rust` clean for these files. Not run against the fakes
yet: the next sweep adds a `couriers3` parity section (every adapter's fake already exists).

- Every courier now has a Rust adapter and a fake in `tools/courier_fakes/`: Blue Dart, DTDC,
  India Post, Xpressbees, Ekart, Shadowfax, DHL Express, FedEx, ShipGlobal (all but
  `createShipment`, which needs TS's saveOrder/forgetOrder callbacks), and RapidShyp's
  `createShipment` (pushed order, picked courier, wrapper; ids taken get `-1`). Anything JS could
  read differently answers Port before the first request; after it, `changing()` makes it a plain
  error. Token caches are per process (Ekart, Xpressbees, Blue Dart, DTDC tracking, FedEx OAuth).
- A label the courier hands back itself (Blue Dart, DTDC) is `labelDocument: {contentType,
  bodyBase64}` in Rust (TS's Uint8Array has no JSON form); the booking flow reads that shape when
  it books in Rust.
- Shared: `courier_js.rs` (JS behaviour: Number/String/JSON.stringify/toFixed/slice/URLSearchParams,
  `valid_pincode`), re-exported from `courier_core`; `courier_fetch_bytes`; `courier_shipfrom.rs`
  (`shipFromFor`; the Store details fallback hands back, `stateCode` not ported).
- New calls: `orders.retryCourierPush` (whole), `returns.arrangePickup` courier pickup (whole,
  late-pickup outbox), `shipments.label` (404 refusal only), `orders.createShipment` (a live
  booking already there is answered; a held parcel 412; the booking hands back).
  `shipments.schedulePickup` answers parcels already on a pickup; `shipments.createManifest`
  picks the primary courier when no parcel names one.
- Courier webhooks are not admin calls: `apps/worker/src/shipments-webhook.ts` (TS), Rust in
  `storefront-rs actions/webhooks_pay/courier.rs` and `worker-rs jobs/shipping_tracker`.
- Next: an after-rollback hook in `main.rs` (TS `bookShipment` writes the refusal note and the
  24-hour `courier_refusal` row after the rollback); then the booking itself
  (`createShipmentForOrder`), `shipments.label` stored copy / `getLabel`, label and manifest
  sheets (PDF + `heavy('export')` rate limit), `shipments.indiaPostLabel`, webhooks
  (`parseWebhook` not on the trait), and a `couriers3` sweep over all fakes.

