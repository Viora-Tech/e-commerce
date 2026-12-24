# api-rs: the admin layout call (store.shell) and the Orders area lists in Rust — still off

Branch `rust-move` only (not dev or main). Nothing calls api-rs unless `API_RS_URL` and
`API_RS_PATHS` are set.

- New in Rust: `store.shell` (what the admin layout reads on every page: apps, app bars,
  logo, orders to ship, plan usage, payments test mode, Approvals, Inbox, drafts, pins,
  claims), `orders.neighbours`, `orders.draftTiles`, `orders.listDrafts`,
  `orders.listAbandoned`, `orders.abandonedStats`; later the same day `orders.getDraft`,
  `orders.getAbandoned`, `orders.profit`, `customers.sheet/segment/overview`, the
  `collections` reads, `discounts.list/stats/get`, `shipments.list/counts/get`,
  `analytics.reports/savedReports/getSavedReport`. 62 procedures in all.
- Fix: the list reads (orders, products, customers, collections, discounts, drafts,
  abandoned) answered a call with no input; TS refuses it (400). They now hand it back to TS.
- Kept on TS: a store with no plan row yet (TS creates it), apps that decide "set up" from
  saved settings (Umami, Search Console, Meilisearch, Chatwoot, GrowthBook, Social), rare
  Approvals rows.
- Parity `apps/api-rs/tools/parity.ts`: full run 1209/1209 on the `commerce_apirs` copy, then
  the new sections (shipments 63/63, reports 16/16) alone; every fixture removed after (checked
  with `tools/dbcheck.ts`).
- Also: the SEO handling days (`handlingMinDays`/`handlingMaxDays`) are now in api-rs's copy of
  the shipping settings schema. The storefront-rs copy (`delivery_db.rs`) still lacks them.
- For the owner to decide: `orders.get` (TS and Rust alike) returns the whole customer row,
  including the encrypted phone and its `phone_index`, to anyone with `orders.read`. Not
  changed; see the api-rs report.
- Progress and what is left: `apps/api-rs/docs/plan.md`.
