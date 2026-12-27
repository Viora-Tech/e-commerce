# worker-rs: shipping-tracker, the other couriers (25 Dec 2026, branch rust-move)

- `apps/worker-rs/src/jobs/shipping_tracker/couriers_more.rs`: tracking for Blue Dart (gateway
  token, one fresh token after a refusal), DTDC (tracking login, one retry), Ekart, Shadowfax
  (forward and reverse pickups), DHL Express, FedEx (OAuth token) and ShipGlobal, each with its
  own config check. All couriers the TS tracker asks are now in Rust.
- `settings.rs`: the whole `ShippingSettingsSchema` check. A store whose saved settings fail it
  (a bad policy, box or courier rule) has no couriers, as in TS.
- A courier's `location: null` (Delhivery, Blue Dart, Shiprocket) is stored as null, as TS does.
- The demo courier reads `WRS_NOW` (parity runs only) so both sides write the same event time.
- Parity (`tools/parity/run.py shipping-tracker`): same as TS on 85 parcels over 17 stores; full
  run 110 of 110 the same. The fixtures now `analyze shipment` so both copies list stores in the
  same order.
- Still off by default (`RUST_WORKER_JOBS`); nothing deployed. Left: a replacement order paid
  with store credit fails that shipment's update.
