# worker-rs: shipping-tracker sweep (25 Dec 2026, branch rust-move)

- New `apps/worker-rs/src/jobs/shipping_tracker/`: the hourly `shipping-tracker` sweep in Rust.
  - `couriers.rs`: tracking for Delhivery (batched), RapidShyp, Shiprocket, Shipway (batched) and
    Xpressbees (re-login on a refused token), with each courier's own config check.
    `WRS_COURIER_FAKE` (tests only) sends every courier call to a fake server.
  - `apply.rs`: `applyTracking` with the lost scan and claim estimate, RTO tasks (serial units
    marked returned), NDR raise/resolve and the "no record of waybill" note.
  - `recompute.rs`: `recomputeOrderStatuses`, imported orders included.
  - `dates.rs`: `courierTimeToIso` and `calendarDayOf`.
- Off by default: it runs only when listed in `RUST_WORKER_JOBS`. Nothing deployed.
- Parity (`tools/parity/run.py shipping-tracker`): same as TS on 36 parcels over 7 stores
  against fake couriers (never a real courier: the TS side's fetch refuses any other host).
- Not ported: Blue Dart, DTDC, Ekart, Shadowfax, DHL Express, FedEx, ShipGlobal tracking (those
  parcels are skipped with a log line); a replacement order paid with store credit fails that
  shipment's update (its carried-over amount needs the profit facts).
