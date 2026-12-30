# Shipments: product names in the table; Print manifest on an order's shipment

**Items column (Shipments table, every tab):** what is in the box, "Wooting 80HE, Glass pad ×2".
- Booked rows: `shipments.list` returns `products` (the order's line titles, `×n` when more than
  one, in line order) — TS `listShipments` (`shipments-workspace.service.ts`) and Rust
  `apps/api-rs/src/procs/shipments.rs` `list` build it with the same SQL `string_agg`.
- To ship rows: built from the row's `items` in the browser (`productsOf` in `shipment-columns.tsx`).
- Copy `shipmentsContent.columns.items` ('Items').

**Print manifest on the order's shipment card** (`shipment-details.tsx`): for a booked parcel not
yet picked up (`status === 'created'`), prints that one parcel's manifest via the existing
`useManifestSheet` / `shipments.manifestSheet({ shipmentIds: [id] })`. Shipments › To be picked up
still prints a whole pickup's.

**Checks:** `cargo test --bin api-rs` 380 passed; packages/api and admin type check clean on the touched files.
