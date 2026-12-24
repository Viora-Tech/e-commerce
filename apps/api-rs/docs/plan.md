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

- Night of 24 Dec (Redis, order page, list pages; all on branch `rust-move`):
  - **Redis client** (`src/redis.rs`, `REDIS_URL`): a small RESP2 client for the visitor counts
    (`{visitors}:<store>:<minute>` and `:d:<YYYY-MM-DD>` HyperLogLogs, PFCOUNT pipelines like
    packages/queue/src/visitors.ts: a failed element counts 0, no connection = zeros). Without
    `REDIS_URL` the procedures that need it fall back to TS.
  - Reads: `dashboard.summary`, `dashboard.charts`, `dashboard.analytics` (the Home page),
    `orders.get` (the order page: lines, payments, refunds, notes, messages, addresses, market,
    gateway events, parcels with holds, booked shipments with label/pickup/cancel/return rules
    per courier, shared boxes, courier orders, balance, customer order count),
    `orders.listPage`, `products.getPage` (incl. "Write with AI" switch from the AI env and
    `ai_settings`), `inventory.stats`, `inventory.facets`, `inventory.list` (every filter, both
    groupings), `analytics.live`, `analytics.bigSaleDays`.
  - Generated tables: `tools/tables.ts` (order-page row shapes), `tools/registry.ts` (courier
    labels and capabilities), `tools/order_actions.ts` (apps' order actions).
  - `src/procs/zodish.rs` + `shipping_settings.rs`: copies of storefront-rs's zod reader for
    the shipping settings (keep in step with apps/storefront-rs).
  - 36 procedures ported in all.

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

Night of 24 Dec, new sections (run alone with `PARITY_ONLY=<name>`):

| Section | Result | What |
| --- | --- | --- |
| `dashboard` | 30/30 | summary (4 map ranges), charts (3 ranges), analytics (10 date/compare cases) with seeded test HyperLogLog keys (deleted after), other roles, phone app, no session |
| `orderGet` | 129/129 | every order of the store, 4 roles, then fixtures: pre-order with balance, refunds + gateway events + notes + messages, store credit + gift card, COD, imported, replacement, cancelled, delivered, other market + billing address, custom item, held/cancelled parcels, packed, booked shipment with courier orders and a missed pickup, shared box, the shipment in 6 states × 6 couriers; split parcels and foreign-currency payments checked to fall back |
| `orderListPage` | 61/61 | every Orders filter set, roles, app actions under 6 store-setting variants (no apps, couriers on/off, installed or not, broken shipping/apps JSON) |
| `productGetPage` | 98/98 | every product, Add product, unknown id, roles, saved/broken shipping boxes, AI toggle; also run with `AI_PROVIDER=mock` (98/98) |
| `inventory` | 61/61 | stats, facets, list: every filter, sort, both groupings, paging, roles; stock fixtures |
| `analytics` | 12/12 | live + big sale days on real data, today's order/cart fixtures, a busy day |
| full run, `commerce_apirs` | 812/813 | everything above plus the earlier checks; the one miss is TS failing to reach Postgres (`CONNECT_TIMEOUT` on its session read) inside one batch test, twice in a row on a busy PC; the same test passed in the run before (807/813 then, the 6 misses were two harness tests still using `dashboard.summary` as the "not ported" example, fixed) |

Every fixture row and setting is restored after; checked by row counts and a hash of the store
row.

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
- Without `REDIS_URL`: `dashboard.summary`, `dashboard.charts`, `analytics.live`.
- `orders.get`: an order with two or more live parcels (part shipping) and an order with a
  captured/refunded payment in another currency (currency conversion); both rare on Waimers.
- `orders.listPage` app actions: an app that decides "set up" itself (`setupState`): none today.

## Next, in order

1. Done: dashboard + Redis, `orders.get`, `orders.listPage`, `products.getPage`, inventory
   lists, `analytics.live`/`bigSaleDays`.
2. Next reads: `analytics.overview` / `report`, `orders.neighbours`, `orders.profit`,
   `customers.overview`, `collections.*`, `shipments.list`/`get`, `discounts.list`, `store.shell`
   and the drafts/abandoned lists; then `orders.get`'s two fallbacks (part shipping, currency).
3. More simple writes: automatic-collection re-sync in Rust (unlocks renames), handle change with
   redirects, GSTIN check, consent writer.
5. Tier 4 money writes: not started; shadow mode first (TS and Rust on fresh fixtures, rows compared).
6. Production: Dockerfile + health, deploy wiring (owner decision), `API_RS_PATHS` rollout.

Honest estimate: 36 of 1,350 procedures are in Rust, but they are the ones the busiest pages
(Home, Orders list and page, Products list and page, Customers, Inventory) call first. The
remaining Tier 1 reads (85 of 117) at today's pace of 5–10 a working day with parity: about 2 weeks;
Tier 2 reads (374, mostly small settings/app reads) a further 3–5 weeks, faster where they are
plain row reads. Simple writes about 0.5 day each.
Simple writes about 0.5 day each; money writes weeks, in shadow first.

## Re-creating the parity copy

```
docker exec main-postgres-1 sh -c "dropdb -U postgres --if-exists commerce_apirs && createdb -U postgres commerce_apirs && pg_dump -U postgres commerce | psql -q -U postgres -d commerce_apirs"
```
