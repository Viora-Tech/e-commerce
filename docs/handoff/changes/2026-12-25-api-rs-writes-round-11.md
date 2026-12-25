# api-rs: "Mark as delivered" on inbound shipments in Rust (25 Dec, branch rust-move)

- `inboundShipments.receive` runs in Rust (off in production like the rest of api-rs), in
  `apps/api-rs/src/procs/kit_writes_k.rs`: every outstanding unit of every purchase order on the
  shipment comes in as accepted, at each order's own location, then the shipment is marked
  delivered. Same refusals as TS: a draft on the shipment (`SHIPMENT_HAS_DRAFTS`), no orders
  (`SHIPMENT_NO_ORDERS`), unknown shipment.
- `purchaseOrders.receive` is now shipment-aware too: an order on an inbound shipment recosts the
  shipment's orders together, and the last order to come in marks the shipment delivered
  (`syncShipmentArrival`). Both share one receive in `kit_writes_d.rs` (`receive_core`).
- Still handed back to TS: a charge on the shipment or on an order (TS splits charges), serial
  numbers on a receipt.
- Sweep `tools/parity_writes.ts`: new section `catalog11` (fixture keys start with `n`).
- Stock edits on bundles and bundle parts no longer hand back: `inventory.edit`,
  `inventory.bulkEdit` and the stock cells of `products.bulkEdit` go through the routed
  `adjustStock` (`adjust_stock_routed` in `kit_writes_orders4.rs`); "Set to" on a bundle answers
  its mirrored count and changes nothing, as in TS. The change sits in `kit_writes_c::adjust_stock`
  and `set_stock`, so every Rust caller of those two now routes bundles too.
- Unswept on purpose (owner's method of 25 Dec): written and `cargo check`ed only; the
  coordinator's one combined sweep runs `catalog11` plus the changed bundle cases in `stock` and
  `catalog10`.
