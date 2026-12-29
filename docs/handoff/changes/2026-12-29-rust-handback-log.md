# Hand-back log: what Rust could not answer, kept for a month

Owner, 29 Dec: before switching Next off, log for a month everything the Rust servers hand back
to Next/TS, fix that list, then switch fully.

**What it does**
- `apps/api-rs/src/gaps.rs`: every `501 x-api-rs: fallback` answer (single calls through a
  middleware, batch items in `rpc_batch`) is counted by procedure (`orders.cancel`) and reason.
- `apps/storefront-rs/src/gaps.rs`: every page Rust skips (`x-plain-skip-reason`) and every action
  it hands back (`x-rs-fallback`) is counted by kind of path (`/products/*`, `/ae/products/*`,
  `/rs/actions/cart-add`) and reason.
- Counts sit in memory and are written once a minute to the new platform table `rust_handback`
  (day in IST, service, path, reason, hits, first_at, last_at). Rows older than 90 days are
  deleted. A database error drops that minute's counts; requests are never slowed or failed.
  `RUST_HANDBACK_LOG=0` turns it off.
- Migration `0331_rust_handback.sql` (additive, grant to `app`), schema
  `packages/db/src/rust-handback-schema.ts`.

**Not logged:** pages Next never sends to Rust (home, cart page, checkout, account and the rest;
see the 29 Dec inventory). Those are known gaps by route, not by traffic.

**Read it:**
`select service, path, reason, sum(hits) from rust_handback group by 1,2,3 order by 4 desc;`

**Checks:** cargo check api-rs and storefront-rs clean; `gaps::tests` pass; migration and upsert
tried in a rolled-back transaction on the local DB (role `app` can read and write).
