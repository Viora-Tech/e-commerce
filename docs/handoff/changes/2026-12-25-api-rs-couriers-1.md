# api-rs couriers, round 1 (unswept)

Courier calls in Rust, tested only against a local fake courier (never a real courier, made-up
keys only). Written and `cargo check`ed only; the coordinator's single build and sweep checks it
(`PW_ONLY=couriers1`).

- `src/procs/courier_core.rs`: the `ShippingProvider` contract as a Rust trait, the registry that
  makes a provider from the store's saved shipping settings (`connectedProviderById`,
  `activeShippingProviders`, secrets decrypted as `decryptShippingSettings`), `courierFetch`
  (status mapping, refusal reasons), `courierJson`, `courierToRpc` and one reqwest client. With
  `API_RS_COURIER_FAKE` set, every courier request goes to that local address instead, with the
  intended host in `x-courier-host`.
- Adapters: `courier_fake.rs` (the demo courier, complete) and `courier_delhivery.rs` (config
  check, tracking, cancel, NDR answer). Every other courier has a stub that answers "not ported",
  so any flow that needs it hands back to TS.
- `src/procs/courier_flows1.rs`: `applyTracking` (now raises NDRs too), `trackNow`,
  `orders.refreshTracking`, `orders.cancelShipment`, `orders.sendBackShipment` (refusals; the RTO
  itself hands back), `shipments.ndrAction`. `shipments.updateTracking` now asks the courier at
  once (trackNow) instead of handing back.
- Fix in `kit_writes_orders3.rs`: `markShipmentCancelled` and `returnShipmentToBooked` refusals are
  400 with the message (TS wraps them in `courierToRpc`), not 412 with `{ block }`.
- Tools: `tools/courier_fake.ts` (one local server for every fake courier, records each request
  and which side sent it), `tools/courier_fakes/delhivery.ts`, `tools/courier_fetch_shim.ts` (points
  TS's courier calls at the fake, refuses any other outside host). `parity_writes.ts` starts the
  fake for every run; section `couriers1` also compares the requests both sides sent.

Hands back: booking, labels, pickups and manifests, rates and quotes, inbound tracking, RTO,
courier lost scans, wallet and COD money (money work), and every courier but Delhivery and the
demo courier.
