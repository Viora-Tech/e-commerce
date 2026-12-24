# api-rs plan and progress

Rust plan step 4: the admin's server side in Rust. Started 24 Dec 2026. Off in production.

## Done (24 Dec)

- Crate `apps/api-rs` (axum, tokio-postgres + deadpool, port 4640), oRPC wire format, fallback.
- Auth like `procedures/base.ts`: Better Auth cookie (signature + `session` row), phone app
  `kmm_at_` token; read-only, falls back where TS writes.
- Store guard like `procedures/store.ts`: membership, role grants (sanitised, statement order),
  exact `FORBIDDEN` / `UNAUTHORIZED` / `no_store` errors, approval ticks → fallback.
- `docs/api-map.md`: all 1,350 procedures with guard, kind, input keys and port tier
  (Tier 1 high-traffic reads, 2 other reads, 3 simple writes, 4 money/destructive).
- Ported (16): `orders.stats`, `orders.tabCounts`, `orders.tiles`, `orders.toShipCount`,
  `orders.couriers`, `orders.facets`, `orders.linePeek`, `orders.list` (every filter of the
  Orders panel), `orders.ids`, `products.stats`, `products.list` (every filter),
  `customers.stats`, `customers.tags`, `inventory.locations`; writes `orders.addNote`,
  `orders.setTags` (with the `store_activity` row).
- Admin hook `apps/admin/src/lib/api-rs/forward.ts` behind `API_RS_URL` + `API_RS_PATHS` (off),
  see `docs/proxy.md`. Unit test 4/4.
- TS bug found by the harness and fixed: `orders.linePeek` wrote an activity row on every popover
  open (#1908).

- Later on 24 Dec (batch, reads, edits):
  - **Batch format**: `POST /api/rpc/__batch__` (buffered and streaming, max 10, 207, items in
    finishing order, a fallback item = status 501 + `x-api-rs: fallback`). The admin hook is now an
    oRPC root interceptor after `BatchHandlerPlugin`, so a batch is split per item: Rust answers
    the ported ones (all items of one tick go to api-rs as one batch), TS the rest, and oRPC
    merges them in the client's order and format. Server-side `call()` (`lib/api.ts`) tries
    api-rs first through `lib/api-rs/call.ts` (same switch, off). Unit test 7/7.
  - Reads: `customers.list` (every filter, phone search by blind index), `customers.get`
    (orders, notes, events, company, addresses, contact-phone suggestion), phones decrypted like
    TS (AES-256-GCM v1/v2, `SETTINGS_SECRET` + `SETTINGS_SECRET_PREVIOUS`; no secret → fallback),
    `products.facets` (ICU collation), `products.get`, `dashboard.tiles`, `dashboard.todos`,
    `dashboard.summaryExtras`.
  - Simple writes: `customers.update`, `products.update` (see the fallbacks below).
  - TS bug #1909 fixed: `dashboard.todos` (and `dashboard.cards`) were catalogued as writes and
    logged an activity row on every home page load.
  - 25 procedures ported in all.

## Parity (tools/parity.ts)

| Run | Result |
| --- | --- |
| `commerce_apirs` (copy of the local DB), first slice, morning 24 Dec | 154/154 |
| `commerce` (local DB), first slice, reads only | 145/145, row counts identical before/after |
| `commerce_apirs`, evening 24 Dec: everything below | **377/377** |

What the 377 cover, on top of the first 154:
- Batches: TS `RPCHandler + BatchHandlerPlugin` vs Rust `__batch__`, buffered + streaming, owner
  and anonymous, and a mixed batch where the fallback items are marked.
- End to end through the admin's real route pieces (RPCHandler + BatchHandlerPlugin +
  `apiRsInterceptor`) against a running api-rs: a mixed batch of 8, buffered + streaming, owner +
  phone app, same answers as plain TS, ported items really from Rust; a single call; the server
  `call()` wrapper on 4 paths.
- `customers.list` × 30 cases, with 6 fixture customers whose phones are encrypted with the
  current key (v2), the previous key, v1, a wrong key, plain text and none; `customers.get` for
  every customer of the store + fixtures + unknown/bad id; phone suggestion `takenBy`.
- `products.facets` with option/value fixtures; `products.get` for every product + bundle and
  pre-order fixtures + unknown id; `dashboard.tiles/todos/summaryExtras`.
- Writes, same call through TS then Rust on the same row (row restored in between): output, row,
  outbox events and activity row: `customers.update` 4 cases, `products.update` 5 cases; every
  fallback case (consent, taken email, GSTIN to check, new phone, bad email, handle change,
  rename while automatic collections exist, bad handle) checked to write nothing in Rust.

Not re-run on the local `commerce` DB this evening (the new checks insert fixture customers and
products; they run on the copy only).

## Fallbacks kept on purpose (TS answers)

- `customers.update`: `acceptsMarketing` (consent history), a new phone (lenientPhone +
  encryption), a non-blank GSTIN (validateGstin), a taken email (CONFLICT), an email Rust is not
  sure Zod takes.
- `products.update`: a handle change (redirects, menus), title/vendor/type while the store has
  automatic collections (re-sync), so in practice on Waimers only status, serials and same-handle
  edits are Rust's today.
- Any call without `SETTINGS_SECRET` in api-rs for the phone-reading procedures.

## Next, in order

1. `dashboard.summary`, `dashboard.charts`, `dashboard.analytics`: they read the Redis visitor
   counts, so api-rs needs a Redis client first (about 1 day with parity).
2. `orders.get` (shipping registry capabilities, balances, courier orders, part shipping): 2–3 days.
3. `orders.listPage`, `products.getPage`, inventory lists, `analytics.*` reads.
4. More simple writes: automatic-collection re-sync in Rust (unlocks renames), handle change with
   redirects, GSTIN check, consent writer.
5. Tier 4 money writes: not started; shadow mode first (TS and Rust on fresh fixtures, rows compared).
6. Production: Dockerfile + health, deploy wiring (owner decision), `API_RS_PATHS` rollout.

Honest estimate: about 0.5–1 day per further Tier 1 read with parity. The ~30 reads behind the
busiest pages (Orders, Products, Customers, Home): 13 of them are done; the rest about 2–3 weeks.
Simple writes about 0.5 day each; money writes weeks, in shadow first.

## Re-creating the parity copy

```
docker exec main-postgres-1 sh -c "dropdb -U postgres --if-exists commerce_apirs && createdb -U postgres commerce_apirs && pg_dump -U postgres commerce | psql -q -U postgres -d commerce_apirs"
```
