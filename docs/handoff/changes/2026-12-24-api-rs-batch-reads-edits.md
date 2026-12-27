# api-rs: batched calls, customer/product reads, simple edits — still off

- api-rs answers the admin's batch format (`/api/rpc/__batch__`, buffered and streaming).
- The admin hook (`apps/admin/src/lib/api-rs/forward.ts`) is now an oRPC root interceptor: inside
  a batch, the ported calls go to api-rs (one batch per tick), the rest to TS, and the answers are
  merged in the original order and format. Server-side `call()` (`lib/api.ts`) tries api-rs first
  via `lib/api-rs/call.ts`. All of it only with `API_RS_URL` + `API_RS_PATHS` set; nothing changes
  without them.
- New in Rust: `customers.list`, `customers.get` (phone numbers decrypted like TS; needs
  `SETTINGS_SECRET`), `products.facets`, `products.get`, `dashboard.tiles`, `dashboard.todos`,
  `dashboard.summaryExtras`, and the simple edits `customers.update`, `products.update` (outbox
  events + activity row; anything with more behind it falls back to TS). 25 procedures in all.
- Parity `apps/api-rs/tools/parity.ts`: 377/377 on the `commerce_apirs` copy of the local DB,
  including an end-to-end run through the admin's real RPC route pieces.
- Bug #1909 fixed: the home page's `dashboard.todos` read logged an activity row on every load.
- Not live: no Dockerfile/deploy change. Progress and what is left: `apps/api-rs/docs/plan.md`.
