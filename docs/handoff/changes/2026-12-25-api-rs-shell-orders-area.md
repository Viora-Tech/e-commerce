# api-rs: the admin layout call (store.shell) and the Orders area lists in Rust — still off

Branch `rust-move` only (not dev or main). Nothing calls api-rs unless `API_RS_URL` and
`API_RS_PATHS` are set.

- New in Rust: `store.shell` (what the admin layout reads on every page: apps, app bars,
  logo, orders to ship, plan usage, payments test mode, Approvals, Inbox, drafts, pins,
  claims), `orders.neighbours`, `orders.draftTiles`, `orders.listDrafts`,
  `orders.listAbandoned`, `orders.abandonedStats`; later the same day `orders.getDraft`,
  `orders.getAbandoned`, `orders.profit`, `customers.sheet/segment/overview`, the
  `collections` reads, `discounts.list/stats/get`, `shipments.list/counts/get`,
  `analytics.reports/savedReports/getSavedReport`, `analytics.overview`, `customers.segments`,
  `analytics.report` (all 36 reports, the profit and payback ones too). 65
  procedures in all.
- `orders.get` no longer hands anything back: orders that ship in parts and payments in
  another currency are answered in Rust too.
- Fix: the list reads (orders, products, customers, collections, discounts, drafts,
  abandoned) answered a call with no input; TS refuses it (400). They now hand it back to TS.
- Kept on TS: a store with no plan row yet (TS creates it), apps that decide "set up" from
  saved settings (Umami, Search Console, Meilisearch, Chatwoot, GrowthBook, Social), rare
  Approvals rows.
- Simple writes in Rust (later on 25 Dec): `products.update` now also changes the handle
  (redirect from the old link, menus follow) and re-syncs automatic collections after a
  rename / vendor / type change; `customers.update` checks a GSTIN like checkout and records
  email marketing consent through the consent writer (history + privacy trail). Checked by a
  new tool, `apps/api-rs/tools/write_parity.ts`: TS writes on one throwaway copy of
  `commerce_apirs`, Rust on another, rows and answers compared, both copies dropped (34/34).
- More reads in Rust (late 25 Dec): the product page's Stock history and Sales cards, its
  collections, the variant and product pickers (`products.searchVariants`, `products.pick`),
  `inventory.history`, `inventory.searchVariants`, `inventory.findByCode` (merchant app scan),
  `store.origin` and `store.getGeneral`.
- Then (night of 25 Dec): exports (`products.exportRows`, `inventory.exportRows`, with the same
  30-per-10-minutes export budget in Redis), `orders.sheet`, `orders.findEmailOwner`,
  `customers.lookupPincode`, `dashboard.cards`, `analytics.targets.list`, and Settings ›
  Payments / Shipping / Notifications reads with secrets masked exactly as TS does (parity
  checks no seeded secret appears in any answer).
- Then: Shipments lists (pickups, manifests, failed deliveries, To book with parts and waits,
  book by order number), the customer export, and Settings › Pre-orders and Online Store ›
  Preferences reads. 93 procedures in all. TS bug filed: #1916 (order number past int4 gives a 500).
- TS bug filed: #1915, a saved secret of an uninstalled app shows in clear in the settings reads.
- Parity `apps/api-rs/tools/parity.ts`: full run 1848/1848 on the `commerce_apirs` copy; every
  fixture removed after (checked with `tools/dbcheck.ts`).
- TS bug filed: #1914, `shipments.productRecharges` (product page warning) is classed as a
  change, so every product page view writes an activity row. Left on TS.
- TS bug filed: #1913, `products.update` with a handle another product has crashes with a 500
  that shows the failed SQL. api-rs hands that case to TS.
- TS bug filed: #1912, `analytics.checkoutDropOff` is classed as a change, so every view writes
  an activity row and it could wait in Approvals. api-rs leaves it on TS for now.
- Also: the SEO handling days (`handlingMinDays`/`handlingMaxDays`) are now in api-rs's copy of
  the shipping settings schema. The storefront-rs copy (`delivery_db.rs`) still lacks them.
- For the owner to decide: `orders.get` (TS and Rust alike) returns the whole customer row,
  including the encrypted phone and its `phone_index`, to anyone with `orders.read`. Not
  changed; see the api-rs report.
- Progress and what is left: `apps/api-rs/docs/plan.md`.
