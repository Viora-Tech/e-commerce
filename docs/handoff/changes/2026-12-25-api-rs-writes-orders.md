# api-rs: writes, orders area round 1 (25 Dec, branch rust-move)

- 9 more admin writes run in Rust, off in production like the rest of api-rs, all in
  `apps/api-rs/src/procs/kit_writes_orders1.rs`:
  - `orders.tagMany`, `orders.archiveMany` (the Orders list's bulk tags and archive, with the
    `heavy('bulk')` budget),
  - `returns.reject`, `returns.close`, `returns.setCourierCost` (no refund, no courier; the
    `return.rejected` outbox row is written like TS),
  - `serials.correct`, `serials.writeOff` (the unit's life rows, the `{ code, serial }` refusals),
  - `shipments.markLost`, `shipments.updateClaim` (the claim estimate from the default courier
    cover, the timeline notes).
- Hand back to TS: a return that holds exchange stock when it would close (TS releases the hold),
  non-ASCII tags or serials (JS case and `\p{C}` rules), uppercase uuids, every Zod refusal.
- Never ported (money, couriers, messages, PDFs, stock): refunds, store credit, cancel,
  collect payment, approve / arrange pickup / receive / restock / exchange / reship of returns,
  booking, cancelling, labels, manifests, NDR, split / join parcels, reship of lost parcels.
- Zod programs `zod/in_ord2_*`, `in_ret2_*`, `in_ser2_*`, `in_shp2_*`.
- Sweep `tools/parity_writes.ts`: new section `orders2` (fixture keys start with `o2`).
  `PW_ONLY=orders2`: 53/53, answers 45/45, DB diff 53/53 (8 hand-back cases replayed through TS,
  nothing written by Rust), every table the same at the end.
