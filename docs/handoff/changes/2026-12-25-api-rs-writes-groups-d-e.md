# api-rs: writes groups D and E, stock documents and the product writer (25 Dec, branch rust-move)

- 20 more admin writes run in Rust, off in production like the rest of api-rs:
  - `apps/api-rs/src/procs/kit_writes_d.rs`: `transfers.save`, `ship`, `receive`;
    `purchaseOrders.save`, `markOrdered`, `receive`, `close`, `cancel`, `reopen`, `duplicate`,
    `setLineWeight`; `suppliers.save`, `suppliers.bulkUpdate`; `inboundShipments.save` (no
    tracking), `inboundShipments.setStatus`.
  - `apps/api-rs/src/procs/kit_writes_e.rs`: `products.save`, `products.duplicate`,
    `products.updateVariant`, `products.removeVariants`, `products.setComponents`.
  - Guards in `kit_routes_writes.rs`.
- No email or PDF is sent by any of them. Hand-backs to TS: anything with images, an order on an
  inbound shipment or with charges (TS splits them), serial numbers on a receipt, bundles and
  their components, uppercase uuids, Zod refines and `z.coerce.date` fields, shipment tracking.
  Full list: `apps/api-rs/docs/plan.md`, "Writes, groups D and E".
- Shared hunks: `rpc::undefined()` (a void procedure answers `{}` like oRPC); kit_writes_c's stock
  helpers and `mo_values::js_trim` are `pub(super)`.
- Sweep `tools/parity_writes.ts` gained the `stockdocs` and `pwriter` sections (image-free fixture
  products, a draft transfer, three purchase orders, a supplier, three shipments). Result: full run
  337/338 (the miss was a harness expectation, now fixed), then the two new sections 98/98; full
  database diff after every case.
