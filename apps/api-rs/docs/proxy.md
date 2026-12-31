# How the admin and the phone app would call api-rs

Status: **built, off.** `apps/admin/src/lib/api-rs/forward.ts`, wired into
`apps/admin/src/app/api/rpc/[[...rest]]/route.ts`. Nothing changes until both variables are set.

## The switch

| Env (admin) | What |
| --- | --- |
| `API_RS_URL` | api-rs, e.g. `http://127.0.0.1:4640` (same host or private network only). |
| `API_RS_PATHS` | Comma-separated procedures to try in Rust, e.g. `orders.list,orders.tiles`. Only ones in `GET /api/rpc-ported` that passed `tools/parity.ts`. |
| `API_RS_TIMEOUT_MS` | Default 1500. After it, TS answers. |

api-rs needs `DATABASE_URL` (the `app` role), the admin's `AUTH_SECRET`, and for the procedures
that show phone numbers the admin's `SETTINGS_SECRET` (+ `SETTINGS_SECRET_PREVIOUS` while keys
rotate). Without `SETTINGS_SECRET` those procedures fall back to TS.

## Per call

The hook is an oRPC root interceptor (`apiRsInterceptor`) passed to the admin's `RPCHandler`.
`BatchHandlerPlugin` runs first, so the interceptor sees every call one by one, whether it came
alone or inside `/api/rpc/__batch__`:

```
browser / phone ──POST /api/rpc/... or /api/rpc/__batch__──▶ admin route
   isCrossOriginBrowserRequest → 403 (unchanged)
   BatchHandlerPlugin splits a batch into items
   apiRsInterceptor, per item: listed path?
      yes ─▶ queued; all items of the same tick (same headers) go to api-rs as ONE
             buffered batch (chunks of 10)
             item answered with x-api-rs: 1   → that answer (success or a deliberate error)
             item marked fallback / api-rs error / timeout → TS handler, same body
      no  ─▶ TS handler (as today)
   BatchHandlerPlugin merges Rust and TS items in the client's mode (buffered/streaming)
```

- A single GET always goes to TS (TS refuses GET for non-GET procedures with 405).
- Server-side calls: `lib/api.ts` → `call()` first tries `callViaApiRs` (`lib/api-rs/call.ts`):
  for a listed path it POSTs to api-rs with the request's cookie/auth headers and deserialises
  with oRPC's serializer; an error comes back as the same `ORPCError`; a fallback runs the
  in-process call as before.
- Rust validates the cookie (or the phone's `kmm_at_` token) and the member's permissions itself;
  the admin forwards only `cookie`, `authorization`, `user-agent` and the IP headers.
- Rust falls back whenever TS would do something it does not: heal a membership, queue a change
  for approval, refuse an input with a Zod error, a procedure not ported. (Session refresh, the
  expired-session delete and the phone's `last_used_at` bump are done in Rust since 31 Dec.) So the answer the merchant sees is always what TS would give, or TS's own.
- Writes Rust takes write the same outbox events and `store_activity` row as TS.
- Phone app: already calls `/api/rpc` over HTTP with `Authorization: Bearer kmm_at_…`, so it goes
  through the same hook with no app change.

## The Inbox live stream

api-rs also answers `GET /api/inbox/stream` (`procs/inbox_stream.rs`, same SSE frames, auth,
`Last-Event-ID` replay and 20 s ping as the admin route). It is not an oRPC call, so the
interceptor above never sends it there: it stays on the admin until a path rule (Traefik, or a
forward in `app/api/inbox/stream/route.ts`) sends it to api-rs. A hand-back there answers
`503 poll`, so the browser polls `inbox.sync` instead.

## What it does not cover yet

- `/api/v1` (access tokens) and MCP: not routed; api-rs refuses neither, it is simply not called.

## Turning it on later (owner decides)

1. Release dev → main (api-rs code ships unused).
2. Build and run the api-rs container next to the admin (Dockerfile not written yet), private port.
3. Set `API_RS_URL` and start with a short `API_RS_PATHS` (e.g. `orders.tiles,orders.tabCounts`);
   watch the admin logs (`rpc <path> ok/fallback`) and add paths.
