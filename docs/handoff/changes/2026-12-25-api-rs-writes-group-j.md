# api-rs: writes group J, deletes and product images (25 Dec, branch rust-move)

- 9 more admin writes run in Rust, off in production like the rest of api-rs:
  - `apps/api-rs/src/procs/kit_writes_j.rs`: `collections.delete` (with the `seo.paths_removed`
    event for a live collection), `products.addImages` and `products.setVariantImages` (files
    already uploaded; nothing is stored or fetched).
  - `kit_writes_d.rs`: `transfers.delete`, `purchaseOrders.delete`, `suppliers.delete`.
  - `kit_writes_f.rs`: `customers.deleteAddress` (the next address becomes the default),
    `customers.deleteSegment`.
  - `edits.rs`: `customers.update` now saves an Indian mobile (E.164, encrypted with its blind
    index; the phone stays proven only when it is the same number). A number abroad still goes
    to TS.
- Every delete here is a plain database delete with no outside call. A purchase order on an
  inbound shipment, a handle `encodeURIComponent` would change and upper-case ids hand back.
- Sweep `tools/parity_writes.ts`: new section `catalog8`.
