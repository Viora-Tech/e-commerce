# api-rs

The Rust admin API (Rust plan step 4, 24 Dec 2026): the oRPC procedures behind the admin screens
and the merchant phone app, in Rust. axum + tokio-postgres (deadpool), the same patterns as
`apps/storefront-rs`. The admin screens stay React; only what they call moves. **Off**: nothing
calls it unless the admin's `API_RS_URL` and `API_RS_PATHS` are set (see `docs/proxy.md`).

- Build: `cargo build --release -j 2` (set `CARGO_TARGET_DIR` outside the repo if you like).
- Run: `DATABASE_URL=postgres://app:app@localhost:5432/commerce AUTH_SECRET=<admin's> PORT=4640 target/release/api-rs`
  (the local `app` login; never a production URL). `GET /healthz`, `GET /api/rpc-ported`.
  Add `SETTINGS_SECRET` (and `SETTINGS_SECRET_PREVIOUS`) for the procedures that show phone
  numbers; the parity script uses the public TS dev default `dev-only-settings-secret`.
- Parity: `cd packages/api && bun ../../apps/api-rs/tools/parity.ts` (api-rs must run with the
  same `AUTH_SECRET`; defaults to the `commerce_apirs` copy of the local DB, see the script).
  `PARITY_SKIP_WRITES=1` for reads only, `PARITY_LOAD=500` adds a small speed run,
  `API_RS_BIN=<path to api-rs.exe>` lets the script start and stop api-rs itself.
- Map: `cd packages/api && bun ../../apps/api-rs/tools/api_map.ts` rewrites `docs/api-map.md`
  (every procedure, its guard, kind and port tier). `tools/ported.ts` feeds its "Ported" table.
- Fragments: `tools/frag*.ts` print the SQL Drizzle renders for core fragments (`paymentFinished`,
  `notTestOrder`, `sellableStockForProducts` ...), which the Rust copies verbatim.
  `tools/sqlof.ts` prints the SQL a TS service sends; `tools/cols.ts` a table's select() column order.
- Input errors: `cd packages/api && bun --no-env-file ../../apps/api-rs/tools/zod_issues.ts` rewrites
  `src/zissues/programs.json` (each procedure's input schema as a program `src/zissues.rs` runs, so a
  handler that hands back bad input answers oRPC's 400 "Input validation failed" with zod's exact
  issues); `tools/zod_issues_parity.ts <cases.json>` writes cases from the real schemas for the
  `zissues::tests::parity_cases` test. A worktree without node_modules adds
  `--preload ../../apps/api-rs/tools/wt_resolve.ts` with `WT=<worktree> MAIN=<main checkout>`.

## How a call runs (`src/main.rs`)

1. `POST /api/rpc/<a>/<b>` → procedure `a.b`; not in `procs::PORTED` → **fallback**.
2. Input `{"json": ..., "meta": []}` (a non-empty meta → fallback). Each procedure reads it like
   its Zod schema (trim, max, enums, defaults); anything Zod would refuse → fallback, so TS
   answers with its own validation error.
3. Who: `src/auth.rs`, like `procedures/base.ts` — the phone app's `Bearer kmm_at_…`, else Better
   Auth's signed session cookie checked against `session`/`user`. Better Auth's own writes are
   repeated (31 Dec, with `ADMIN_URL` set): an expired session is deleted (then 401), one older
   than a day is extended (unless `dont_remember` or a valid cookie cache would answer first),
   and a phone's `last_used_at` is bumped every 5 minutes.
4. Store: `src/scope.rs`, like `procedures/store.ts` — membership, `store_member` + role grants,
   the same `FORBIDDEN` / `no_store` errors. A member with no `store_member` row (TS heals it by
   writing) → fallback. A change whose permission the role ticks "Needs approval" → fallback
   (TS queues it in Approvals).
5. One transaction: `set_config('app.store_id', …), set_config('app.actor_name', …)` (RLS), the
   procedure, for writes the `store_activity` row in a savepoint (`recordChange`), commit.
6. Answer in the oRPC wire format (`src/rpc.rs`): dates as ISO strings with `meta` `[1, path…]`,
   errors `{defined:false, code, status, message, data}`, header `x-api-rs: 1`. A fallback is
   `501` with `x-api-rs: fallback` and the reason in `x-api-rs-reason`; nothing was written.

Not repeated (yet): the step-up gate (only `sensitive` procedures, none ported), access tokens
(`/api/v1`) and MCP (cookie and phone routes only), Better Auth's 5-minute cookie cache (api-rs
always reads the session row, so a revoked session stops at once), the wide log event (one stdout
line per call instead), Sentry.

| Env | Default | What |
| --- | --- | --- |
| `DATABASE_URL` | local `app` login | The `app` role (row-level security on). |
| `AUTH_SECRET` | none | The admin's Better Auth secret; without it every cookie call is 401. |
| `PORT` / `BIND` | `4640` / `127.0.0.1` | Never expose it publicly. |
| `POOL` | `10` | Database connections. |
| `REDIS_URL` | none | Dragonfly/Redis for the visitor counts (Home, live view). Unset: those procedures fall back to TS. |

Progress, parity numbers and what is left: `docs/plan.md`.
