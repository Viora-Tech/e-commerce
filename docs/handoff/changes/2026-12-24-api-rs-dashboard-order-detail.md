# api-rs: Home page, order page, list pages and inventory in Rust — still off

Branch `rust-move` only (not dev or main).

- api-rs has a small Redis client (`REDIS_URL`) for the visitor counts, read exactly like
  packages/queue/src/visitors.ts. Without `REDIS_URL` the calls that need it fall back to TS.
- New in Rust: `dashboard.summary`, `dashboard.charts`, `dashboard.analytics` (Home),
  `orders.get` (the order page), `orders.listPage`, `products.getPage`, `inventory.stats`,
  `inventory.facets`, `inventory.list`, `analytics.live`, `analytics.bigSaleDays`. 36
  procedures in all (32 of the 117 Tier 1 reads).
- Kept on TS on purpose: an order shipping in two or more parcels and an order with a
  foreign-currency payment (`orders.get`), anything needing Redis when `REDIS_URL` is unset.
- Parity `apps/api-rs/tools/parity.ts` (sections with `PARITY_ONLY=dashboard,orderGet,
  orderListPage,productGetPage,inventory,analytics`): every section matches TS exactly on the
  `commerce_apirs` copy, with fixtures for each case; all fixture rows, store settings and
  test Redis keys are restored afterwards.
- Not live: no Dockerfile, deploy or routing change. Progress and what is left:
  `apps/api-rs/docs/plan.md`; the procedure map: `apps/api-rs/docs/api-map.md`.
