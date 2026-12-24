# api-rs: the admin layout call (store.shell) and the Orders area lists in Rust — still off

Branch `rust-move` only (not dev or main). Nothing calls api-rs unless `API_RS_URL` and
`API_RS_PATHS` are set.

- New in Rust: `store.shell` (what the admin layout reads on every page: apps, app bars,
  logo, orders to ship, plan usage, payments test mode, Approvals, Inbox, drafts, pins,
  claims), `orders.neighbours`, `orders.draftTiles`, `orders.listDrafts`,
  `orders.listAbandoned`, `orders.abandonedStats`. 42 procedures in all.
- Kept on TS: a store with no plan row yet (TS creates it), apps that decide "set up" from
  saved settings (Umami, Search Console, Meilisearch, Chatwoot, GrowthBook, Social), rare
  Approvals rows.
- Parity `apps/api-rs/tools/parity.ts` (`PARITY_ONLY=shell,ordersArea`): 29/29 and 45/45 on
  the `commerce_apirs` copy, every fixture removed after (checked with `tools/dbcheck.ts`).
- For the owner to decide: `orders.get` (TS and Rust alike) returns the whole customer row,
  including the encrypted phone and its `phone_index`, to anyone with `orders.read`. Not
  changed; see the api-rs report.
- Progress and what is left: `apps/api-rs/docs/plan.md`.
