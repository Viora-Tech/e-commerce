# Shiprocket tracking reads the real reply shape (2 Jan 2027)

Branch `fix-shiprocket-track` (from `origin/dev` 444070c7b). No migration, no setting.

## Cause

Every Shiprocket tracking poll failed with "Shiprocket has no record of this AWB.", so Shiprocket
shipments never got scans (a delivered Blue Dart-via-Shiprocket parcel stayed at "Label created").
`track()` called GET `/courier/track/awb/{awb}` and read `Object.values(data)[0]?.tracking_data`,
the shape of the bulk endpoint POST `/courier/track/awbs` (`{ "<awb>": { tracking_data } }`). The
single-AWB endpoint returns `{ "tracking_data": { ... } }` at the top level
(apidocs.shiprocket.in, trackAwb), so the first value was the tracking_data object itself and its
`.tracking_data` was undefined. Second slip: the status was read from
`tracking_data.current_status`, but Shiprocket puts it in `tracking_data.shipment_track[0]`.
Our tests and the courier fakes used the wrong keyed shape, so nothing caught it.

## Fix (TS and the Rust copies, same logic)

- `tracking_data` is read at the top level first; the AWB-keyed shape (`data[awb]`, then the first
  value) is still accepted as a fallback.
- `track_status: 0` (or no scans plus an `error`) throws the same `bad_response` error, worded
  with Shiprocket's own text ("Aahh! There is no activities found in our DB...", "Ohh! AWB has
  been cancelled."), clipped to 200 characters; no text gives "Shiprocket has no tracking scans
  for this AWB yet.". "Shiprocket has no record of this AWB." now only means no tracking_data.
- Status: `shipment_track[0].current_status`, falling back to `tracking_data.current_status`.
- Each scan's status uses Shiprocket's `sr-status-label` ("PICKED UP", "DELIVERED") when present
  and not "NA"; the `status` field is often a courier code (Blue Dart "000-T-DL") that maps to
  nothing. The scan description is unchanged (`activity || status`).
- Status words (`mapShiprocketStatus`, Rust `map_status` / `map_shiprocket`): "rto" (as a word:
  start, or not next to a letter/digit, so "RTO Initiated", "rto_ofd", not "Sorto") and
  "returned" are checked BEFORE "delivered", so "RTO Delivered" is `rto`. "undelivered" /
  "not delivered" (Shiprocket's failed attempt, NDR) map to `in_transit`, as RapidShyp and
  Shipway map it (there is no failed-attempt status in `ShipmentStatus`); this is also checked
  before "delivered", which used to swallow both.

Files:
- `packages/shipping-shiprocket/src/shiprocket.ts` (`trackingDataOf`, `track`) and its tests.
- `apps/api-rs/src/procs/courier_shiprocket.rs`: `track` body moved into pure
  `tracking_data_of` / `tracking_from`, with a new `track_tests` module.
- `apps/storefront-rs/src/couriers/shiprocket.rs`: the same file copy, kept identical.
- `apps/worker-rs/src/jobs/shipping_tracker/couriers.rs`: `shiprocket_tracking` (the Rust
  tracker, off on live) with two tests.

## Checks

- `packages/shipping-shiprocket`: vitest 76/76 and tsc (TS 7) clean; biome format + lint clean.
- api-rs: full `cargo test` 501 passed, 7 ignored (7 in `courier_shiprocket::track_tests`).
- storefront-rs `cargo test -- couriers` 15 passed (7 shiprocket); worker-rs
  `cargo test -- shipping_tracker` 14 passed (3 new shiprocket).
- No real calls to Shiprocket: TS tests use `fakeFetch`, Rust tests call the pure parse function.

## Left

- `apps/api-rs/tools/courier_fakes/shiprocket.ts` and `apps/worker-rs/tools/parity/run.py` still
  answer in the keyed shape. That still parses (fallback), so parity runs are unaffected; move them
  to the top-level shape when next touched.
- After release, the next tracker tick should fill the stuck Shiprocket shipments; nothing to run.
