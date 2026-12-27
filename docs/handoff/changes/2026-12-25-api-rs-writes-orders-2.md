# api-rs: writes, orders area round 2 (25 Dec, branch rust-move)

- 5 more admin writes run in Rust, off in production like the rest of api-rs, in
  `apps/api-rs/src/procs/kit_writes_orders2.rs`:
  - `returns.restock` and `returns.receive`: stock back on the shelf at the parcel's location,
    the serial units marked returned / back in stock, the order's statuses worked out again
    (`apps/api-rs/src/procs/order_recompute.rs`, shared by later ports), the `return.received`
    outbox row.
  - `serials.add` and `serials.importRows`: units added or put back in stock, every refusal
    reason as TS gives it.
  - `shipments.joinParcels` ("Ship together"): parcels joined, saved courier routes merged.
- Hand back to TS: bundle stock, an exchange whose new item already went out, a held exchange item
  on a closed return, a GST invoice draft on the order, parcel shares that need GST merged, every
  refused join, non-ASCII serials or SKUs, every Zod refusal.
- Still never ported: refunds, store credit, cancel, collect payment, approve / arrange pickup /
  exchange / reship of returns, booking, labels, manifests, NDR, split parcels.
- Sweep `tools/parity_writes.ts`: new section `orders3` (fixture keys start with `o3`).
  `PW_ONLY=orders3`: 45/45 match; answers 31/31, DB diff 45/45 (14 hand-back cases replayed through TS, nothing written by Rust), every table the same at the end; no fix rounds.
