# api-rs: fewer hand-backs, and the Inbox live stream (31 Dec)

Branch `feat/api-rs-handbacks` (from `origin/dev`). Rust only; api-rs is off on live, so nothing
live changes. Not pushed.

## Ranking (by code, not by live data)

The real list is the `rust_handback` table on live, which was not read. Ranked from the code
instead, favouring reasons that sit in front of many procedures:

1. **Auth writes** (`src/auth.rs`): in front of every procedure. Every signed-in admin handed back
   once a day (session refresh), and the phone app once every 5 minutes of use
   (`last_used_at`). Most likely the biggest real hand-back count.
2. **Invoice settings for a store that never saved them** (11 sites): every GST invoices read and
   write for a store that has not opened GST settings yet.
3. **No `store_plan` row yet** (7 sites): billing shell, automations, staff invites, storage room.
4. Input validation ("TS gives the Zod error" and similar, about 60 sites): only reached when the
   admin sends input Zod refuses, which its own forms rarely do. **Not done** (see below).

## What changed

- **Session refresh / expired session / phone `last_used_at`** (`auth.rs`, commit 1). Better Auth
  1.7.14 `getSession` (cookie cache on, `deferSessionRefresh` off), as called server-side by
  `procedures/base.ts` (its cookie changes are dropped there, so only the rows matter):
  - expired row: `delete from session where token = $1`, then `401 Sign in required`;
  - past `updateAge` (1 day): `update session set expires_at = now + 7 d, updated_at = now where
    token = $1` (JS milliseconds), unless the signed `dont_remember` cookie is there or a valid
    `session_data` cookie cache would have answered first (same token, version 1, unexpired), in
    which case TS writes nothing and neither does Rust; a row deleted meanwhile hands back;
  - phone token: `update mobile_session set last_used_at = $now` every 5 minutes, outside the
    store transaction, like `authenticateMobileAccess`.
  Only when `ADMIN_URL` is set (so the cookie names are the ones TS reads); without it the old
  hand-backs stay. If the procedure itself then hands back, TS sees an already refreshed session
  and does not write again: the same end state.
- **Invoice settings defaults** (`procs/invoice_load.rs`, commit 2): one `loadSettings`. Saved
  settings parse as before; with no row, the seller block is filled from the store row (name, a
  GSTIN that passes `validateGstin` kept as stored, `StoreAddressSchema` lines/city/PIN, the state
  code via `gstState`, contact email/phone) and parsed by the same `invoice_settings` program.
  Used by `fin_gst1`, `fin_gst2`, `files_gst` (sales register), `gst_returns`, `kit_batch4`
  (settings.get, queue.list), `kit_batch7`, `kit_batch9`, `kit_batch12`, `kit_writes_i`
  (taxes.save, reads the store row after its own updates in the same transaction, like TS).
- **`ensureStorePlan`** (`procs/store_plan_row.rs`, commit 2): a store with no row gets the
  14-day Growth trial row in the call's transaction (`newId()` SQL, `on conflict (store_id) do
  nothing`), then the caller reads as before. Used by `shell.rs`, `kit_batch11`,
  `kit_writes_content9` (media presign storage room, manual workflows), `kit_writes_marketing2`,
  `ba/invites.rs` (staff seats).
- **Inbox live stream** (`procs/inbox_stream.rs`, `GET /api/inbox/stream`, commit 3): same as
  `apps/admin/src/app/api/inbox/stream/route.ts` + core `inboxStreamResponse`: `inbox.streamAccess`
  through the normal `run` (401 `Unauthorized`, 403 `Forbidden`, other errors 503 `poll` with
  `Retry-After: 30`), the RLS login check, `retry: 3000` + `ready`, replay after `Last-Event-ID` /
  `?after=` (`replayFloorId`, 5 s overlap, 200 messages, own store transaction, `messageView`),
  live events from `SUBSCRIBE inbox:{storeId}` (3 s timeout), each message once by id, `event:
  ping` every 20 s, the same SSE headers, at most 2,000 streams. Differences: one Redis
  subscriber per stream instead of one per process (admin streams are few); the stream ends when
  that connection drops (the browser reconnects and replays); a hand-back in the access check
  answers 503 poll (no TS route behind it), and is counted in `rust_handback` as
  `api/inbox/stream`. **Off**: nothing routes `/api/inbox/stream` to api-rs yet
  (`docs/proxy.md`, "The Inbox live stream").

Hand-back call sites (`Out::Fallback(` / `back(` / `fallback(` / `fb(` / `hand_back(` in
`apps/api-rs/src`): **3,137 → 3,125**. The reasons removed: "no saved invoice settings" 11 → 0,
"no store_plan row yet" 7 → 0 (one stays as "store_plan missing after ensureStorePlan", which TS
answers with a thrown error), and the three auth reasons now only when `ADMIN_URL` is unset.

## Checks

- `cargo test --bin api-rs`: 402 passed, 0 failed, 6 ignored. New tests: `invoice_load`
  (StoreAddressSchema rules, defaults with a seller parse), `inbox_stream` (replayFloorId and
  sseFrame byte for byte against the TS functions' output).
- **Not run**: `tools/parity.ts`. This worktree has no `node_modules` (no `bun install`, by the
  rules), and the local Postgres did not answer a connection within 30 s, so no local DB copy was
  made. Before routing: run parity for `gstInvoices.settings.get` / `queue.list` on a store with no
  `invoice_settings` row, a `billing.*` / `automations.usage` call on a store with no `store_plan`
  row, any call with a cookie session older than a day (then compare `session.expires_at`), and
  `/api/inbox/stream` against the admin route (curl both, publish one event, compare bytes).

## Still handed back (what is left, ranked)

1. **Zod input errors** (~60 sites say so; most "input: …" reasons are the same thing): needs
   `zparse` to produce Zod 4's `issues` (code, path, message, and which checks stop early) for
   the input programs, then `parse_in` can answer `400 Input validation failed` with
   `data.issues` (the shape `ba/invites.rs` already builds by hand). One generic change, but it
   must be proven issue by issue against TS.
2. **Needs approval (TS queues it)** (`main.rs`): `queueForApprover` + `approvalKind` /
   `isReadPath` catalogue lookups; only roles with "Needs approval" ticks hit it.
3. **Membership heal** (`scope.rs`): `seedSystemRoles` + invitation role; rare (legacy members).
4. `no SETTINGS_SECRET` (27): configuration, not code; set the variable when api-rs is deployed.
5. "cost outside int" (8), "amount past an integer" (5), dev log email channel (5), local storage
   delete (4), non-ASCII email lower-casing (4), `two default GST registrations` (5): small,
   each needs its own TS behaviour copied.
6. Left alone on purpose: Shopify import, MJML / visual email builder, WhatsApp template preview,
   payment refunds.
