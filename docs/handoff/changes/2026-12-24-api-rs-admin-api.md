# Rust admin API (api-rs), step 4 of the Rust plan — off

- New crate `apps/api-rs` (axum + tokio-postgres, port 4640). It answers `/api/rpc/<path>` in the
  oRPC wire format for the procedures it has ported, with the same JSON as `packages/api`;
  anything else, or any call where TS would write first (session refresh, membership heal,
  approval queue, a Zod error), answers `501 x-api-rs: fallback` so TS handles it.
- Auth and permissions like `procedures/base.ts` + `store.ts`: Better Auth session cookie, the
  phone app's `kmm_at_` token, role grants, the same refusal messages.
- Ported: 14 reads (orders list/ids/stats/tabs/tiles/to-ship/couriers/facets/line peek, products
  list/stats, customers stats/tags, inventory locations) and 2 writes (`orders.addNote`,
  `orders.setTags`, with the activity row).
- Parity harness `apps/api-rs/tools/parity.ts`: 154/154 on a copy of the local DB (reads, 6 roles
  or no-session cases, writes row by row), 145/145 reads on the local DB itself (restored).
- `apps/api-rs/docs/api-map.md`: all 1,350 procedures ranked; `docs/plan.md`: progress and next.
- Admin hook (`apps/admin/src/lib/api-rs/forward.ts`, wired in `/api/rpc`): only with
  `API_RS_URL` and `API_RS_PATHS` set; batches and GETs stay on TS. Nothing changes without them.
- Bug #1908 fixed: `orders.linePeek` (Orders items popover) wrote an activity row per open.
- Not live: no Dockerfile/deploy change. To try locally see `apps/api-rs/README.md`.
