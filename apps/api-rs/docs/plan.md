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

## Parity (tools/parity.ts)

| Run | Result |
| --- | --- |
| `commerce_apirs` (copy of the local DB, 24 Dec): reads, roles, no-session, writes | **154/154** |
| `commerce` (local DB): reads, roles, no-session (`PARITY_SKIP_WRITES=1`) | **145/145**, row counts identical before/after |

What the 154 cover: 13 reads as the owner, `orders.list` + `orders.ids` × 33 filter sets,
`products.list` × 22, the phone-app token on 2 reads, 6 guarded paths × (admin, staff, a limited
custom role, no store picked, anonymous, forged cookie), `orders.setTags` / `orders.addNote`
output + changed row + activity row (and an unknown order), and the approval-tick fallback.
Expected fallbacks (inputs Zod refuses) count as a pass only when TS answers 400.

Speed (`PARITY_LOAD=500`, 10 at a time, same PC, TS in-process `call()` vs Rust over HTTP):
orders.list 234 → 249 calls/s, orders.tiles 355 → 743, products.list 316 → 388. The database
does most of the work, so the gain is small for the list pages. api-rs memory after the runs:
18 MB working set (25 MB peak).

## Next, in order

1. **Batch format** (`/api/rpc/__batch__`): most admin page loads batch their calls, so without
   it the hook rarely fires. Then the server-side `call()` wrapper for pages/actions (proxy.md).
2. Tier 1 reads left: `orders.get` (needs the shipping registry's capabilities, balances, courier
   orders, part shipping), `orders.listPage`, `customers.list` / `customers.get` (needs
   `SETTINGS_SECRET` to decrypt phones: AES-256-GCM v1/v2 blobs, `aes-gcm` crate is in the
   offline cache), `products.get` / `getPage`, `products.facets` (ICU collation: copy
   storefront-rs `collate.rs`; `parseStoreTax`), inventory lists, `dashboard.*`, `analytics.*`.
3. Tier 3 simple writes: product field edits (`products.update`: handle change leaves a redirect
   and must notify the storefront cache), customer notes/tags, order notes via `orderNote`.
4. Tier 4 money writes (refunds, cancels, edits, payments): not started; only after 1–3, run
   in shadow mode first (TS and Rust on fresh fixtures in the test DB, rows compared).
5. Production: Dockerfile + health, deploy wiring (owner decision), `API_RS_PATHS` rollout.

Honest estimate: the guard, auth and wire format are done, so each further read is mostly its
SQL plus post-processing: about 0.5–1 day per Tier 1 read with parity (orders.get 2–3 days).
All of Tier 1 + 2 (~700 reads): many weeks; a pragmatic goal is the ~30 reads behind the
busiest pages (Orders, Products, Customers, Home) in 3–4 weeks, then writes.

## Re-creating the parity copy

```
docker exec main-postgres-1 sh -c "dropdb -U postgres --if-exists commerce_apirs && createdb -U postgres commerce_apirs && pg_dump -U postgres commerce | psql -q -U postgres -d commerce_apirs"
```
