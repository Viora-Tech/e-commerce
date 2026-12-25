# api-rs: writes group C, entry and extra field values, collections, stock (25 Dec, branch rust-move)

- 12 more admin writes run in Rust, off in production like the rest of api-rs:
  - `apps/api-rs/src/procs/mo_values.rs`: the content field value checker (validate.ts,
    field-values.ts rich values, references.ts), ported once, and on it
    `metaobjects.createEntry`, `updateEntry`, `setMetafields`.
  - `apps/api-rs/src/procs/kit_writes_c.rs`: `collections.create`, `update`, `reorder`,
    `setForProduct`; `inventory.createLocation`, `updateLocation`, `edit`, `bulkEdit` (variants
    with their own stock; bundles hand back); `products.bulk` status / add tag / remove tag.
  - Guards in `kit_routes_writes.rs`.
- Small shared hunks: `kit_writes_a::slugify` is `pub(super)`; `collection_sync::Rules` has
  `id()` / `reads_stock()`; `writes::area_of` maps collections → products and the purchase /
  transfer namespaces → inventory, as `NAMESPACE_AREA` does (activity rows).
- Sweep `tools/parity_writes.ts` gained the group C sections (entries, metafields, collections,
  locations, stock, pbulk, members). `members` signs in a non-owner role for
  `store.updatePreferences`, extra fields with and without the record's grant, and an
  approval-queued stock edit. Result: 241/241 (77 new cases), full database diff after every
  case; `cargo test --release -- kit_writes_a kit_writes_b mo_values` 7/7.
- Not ported and why: `apps/api-rs/docs/plan.md`, "Writes, group C".
