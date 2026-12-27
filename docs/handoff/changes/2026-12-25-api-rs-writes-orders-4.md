# api-rs: writes, orders area round 4 (25 Dec, branch rust-move)

- Stock made from other items now runs in Rust (`apps/api-rs/src/procs/kit_writes_orders4.rs`):
  a bundle's stock change lands on its components with the bundle named in stock history, low /
  out of stock and back-in-stock events for the whole family. Returns restock and the label
  cancel use it, so bundles no longer hand back there.
- 3 more writes in Rust: `orders.markNotShipped`, `orders.markLineNotShipped`,
  `orders.markNotDelivered` (database only, nothing is sent).
- Sweep `tools/parity_writes.ts`: new section `orders5` (fixture keys start with `o5`).
  `PW_ONLY=orders3,orders4,orders5`: 128/128 match; answers 100/100, DB diff 128/128, every table
  the same at the end; no fix rounds.
