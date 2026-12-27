# worker-rs: more automation step actions in Rust (25 Dec, branch rust-move)

The Rust step queue (`automations-step`, off by default) now runs these actions itself instead
of handing the run to TS:

- `order.hold` / `order.release`: the parcels' hold columns, the order note, the summary and
  output as `holdFulfillment` / `releaseFulfillment` (a draft or cancelled order is "Nothing left
  to hold").
- `collection.add_product` / `collection.remove_product`: manual collections only, the next
  position as `appendToCollections`, `catalog.products_changed` and `product.updated` (with the
  automation cause) events.
- `order.set_metafield`, `customer.set_metafield`, `product.set_metafield` for the plain field
  types (single and multi line text, whole and decimal numbers, yes/no, date, link), with the
  same checks and messages as `validateFieldValue` (lists, max items, min/max, choices, dates).

Code: `apps/worker-rs/src/jobs/automations/records.rs` (new), `step.rs` (the dispatch, config
checks, the hand-over rule). Still handed to TS: `order.cancel` (stock, store credit, gift cards,
coupon uses and status recompute are shared money code), `order.fulfil`, messages, HTTP, app
actions and extra fields of the richer types (references, rich text, money, groups).

Parity (`tools/parity/run.py`, `automations-step`): 10 more runs (hold / release on parcels,
release of an old hold, a draft and a missing order, 8 collection steps incl. a missing and a
smart collection and a bad id, 9 order / customer field steps incl. clearing, wrong values and an
unknown field, product list / decimal fields and a reference field handed to TS mid-run, a cancel
handed to TS). Nothing live changes: Rust stays off, TS keeps running.
