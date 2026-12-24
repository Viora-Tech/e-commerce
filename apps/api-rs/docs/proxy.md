# How the admin and the phone app would call api-rs

Status: **built, off.** `apps/admin/src/lib/api-rs/forward.ts`, wired into
`apps/admin/src/app/api/rpc/[[...rest]]/route.ts`. Nothing changes until both variables are set.

## The switch

| Env (admin) | What |
| --- | --- |
| `API_RS_URL` | api-rs, e.g. `http://127.0.0.1:4640` (same host or private network only). |
| `API_RS_PATHS` | Comma-separated procedures to try in Rust, e.g. `orders.list,orders.tiles`. Only ones in `GET /api/rpc-ported` that passed `tools/parity.ts`. |
| `API_RS_TIMEOUT_MS` | Default 1500. After it, TS answers. |

api-rs needs `DATABASE_URL` (the `app` role) and the admin's `AUTH_SECRET`.

## Per call

```
browser / phone ──POST /api/rpc/orders/list──▶ admin route
   isCrossOriginBrowserRequest → 403 (unchanged)
   viaApiRs: listed path, single call, POST?
      yes ─▶ api-rs ─▶ x-api-rs: 1        → that answer (success or a deliberate error)
                     └▶ x-api-rs: fallback → TS handler, same body
                     └▶ other / error / timeout → TS handler, same body
      no  ─▶ TS handler (as today)
```

- Rust validates the cookie (or the phone's `kmm_at_` token) and the member's permissions itself;
  the admin forwards only `cookie`, `authorization`, `user-agent` and the IP headers.
- Rust falls back whenever TS would do something it does not: refresh a session, heal a
  membership, queue a change for approval, refuse an input with a Zod error, a procedure not
  ported. So the answer the merchant sees is always what TS would give, or TS's own.
- Writes Rust takes write the same `store_activity` row as TS.

## What it does not cover yet

- **Batched calls.** The admin's browser client batches calls made together
  (`/api/rpc/__batch__`, `BatchHandlerPlugin`), and most page loads do that. Next step: api-rs
  answers the batch format, or the hook splits a batch into Rust-able and TS parts.
- **Server-side calls.** Admin pages and server actions call procedures in-process
  (`lib/api.ts` → `call()`), not over HTTP. To move those: a `call()` wrapper that, for listed
  paths, POSTs to api-rs and deserialises with `StandardRPCJsonSerializer`, falling back to the
  in-process call. Same switch, same list.
- **Phone app.** It already calls `/api/rpc` over HTTP with `Authorization: Bearer kmm_at_…`, so it
  goes through the same hook with no app change.
- `/api/v1` (access tokens) and MCP: not routed; api-rs refuses neither, it is simply not called.

## Turning it on later (owner decides)

1. Release dev → main (api-rs code ships unused).
2. Build and run the api-rs container next to the admin (Dockerfile not written yet), private port.
3. Set `API_RS_URL` and start with a short `API_RS_PATHS` (e.g. `orders.tiles,orders.tabCounts`);
   watch the admin logs (`rpc <path> ok/fallback`) and add paths.
