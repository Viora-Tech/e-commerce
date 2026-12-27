# api-rs: writes group K, product delete, bulk sheet, PO costs, scan a new code (25 Dec, branch rust-move)

- 5 more admin writes run in Rust, off in production like the rest of api-rs, all in
  `apps/api-rs/src/procs/kit_writes_k.rs`:
  - `products.delete`: deleted when nothing points at it (collection links, back-in-stock
    signups, option values, stock history, levels, variants, options, media, then the product,
    with `seo.paths_removed` for a live one); archived with its variants when an order, a cart,
    a purchase order or transfer line, or a review points at it.
  - `products.bulkEdit`: every row is checked first (twice in the sheet, rows of one product that
    disagree, compare-at below price, HSN, box sizes, SKUs in the sheet and on other variants,
    handles, manual collections, locations); then products, collection links, variants and stock
    are written with the undo rows, handle redirects, boxes settled, sale costs filled, events,
    and the automatic collections re-synced.
  - `purchaseOrders.updatePastOrderCosts` (order or inbound shipment) and
    `purchaseOrders.applyCostToSoldLines`: the costing group is locked (shipment, then its orders
    by id), landed costs averaged per variant, and only the sold lines TS would touch change.
  - `inventory.saveScannedCode` with the run-once ledger (`stock_request`): the same request id
    answers the saved answer with `replayed: true`; another input under that id is refused.
- `writes.rs`: an activity note with a label and id but no before/after keeps the input as its
  changes, as TS does.
- Hand-backs: a stock cell on a bundle, stock cells without inventory access (or needing
  approval), upper-case ids, non-ASCII SKUs or codes (JS case folding), a handle
  `encodeURIComponent` would change.
- Sweep `tools/parity_writes.ts`: new section `catalog9` (fixture keys start with `k`).
