# New admin: the real sidebar on the first frame, not the grey skeleton (2 Jan 2027)

Branch `agent-shell` (from `origin/dev`). Owner-approved: two visible changes, nothing else.

## What changes for the member

1. **Repeat visits**: the sidebar, store switcher and counts from the last visit draw at once
   (localStorage), then the fresh copy is read in the background and replaces it.
2. **First visit**: the SPA's server (`apps/admin-spa/scripts/serve.ts`) reads the shell with
   the member's cookie and sends it inside `index.html`, so the sidebar draws on the first frame.

## How

- `src/lib/shell-boot.ts` (called first thing in `src/main.tsx`): seeds the `['shell']` query
  before the router starts, so `_admin`'s `ensureQueryData(shellQuery())` answers at once.
  Order: the page's `<script type="application/json" id="shell-data">` (fresh) → the kept copy
  (seeded with `updatedAt: 0`, so it is stale and read again at once) → nothing (the read starts
  now instead of when the router reaches `_admin`). If a kept copy's background read says
  "signed out", the query is removed and the member goes to `/login?next=…`, as today.
- `src/lib/shell-cache.ts`: localStorage key `koomerce.admin.shell`, one entry:
  `{ v: 1, savedAt, userId, json, meta }` where `json/meta` is the oRPC JSON serializer's form of
  `{ session: { user: { id, name, email: '', image }, session: { id: '', activeOrganizationId } },
  stores: [{ id, name, slug }], shell: <store.shell answer>, storefrontUrl }`.
  No email, no session id, no token. Thrown away when older than 7 days, another version,
  unreadable, `userId` not the entry's user, or the active store not among the stores. Removed on
  Better Auth's `$sessionSignal` (sign-out, sign-in, `organization/set-active`, create/delete/leave
  org) and whenever `shellQuery` finds nobody signed in. Written after every fresh `shellQuery` read.
- `src/lib/shell-prefetch.ts` (server): for a top-level page load (`Sec-Fetch-Dest: document`
  or none, no prefetch) of an admin address (not `/login`, `/oauth`, `/accept-invitation`,
  `/onboarding`, `/platform`) with a cookie, reads `/api/auth/get-session`,
  `/api/auth/organization/list`, `POST /api/rpc/store/shell` and `POST /api/rpc/store/origin`
  (body `{}`, as RPCLink sends a no-input call) **all at once**, through `ADMIN_API_URL` with
  the same 501/404 hand-back replay to `ADMIN_FALLBACK_URL` as the `/api` proxy. Only cookie,
  user agent, language, host and forwarded headers go upstream (never `Sec-Fetch-*`). Gives up
  after 300 ms (`SHELL_PREFETCH_MS`) and aborts the reads. The session token is never put in the
  page. Set-Cookie from the session/stores reads (session renewal) is passed on.
- `src/lib/shell-inline.ts`: `store.shell` is inlined as the RPC body (`{ json, meta }`) and read
  back with oRPC's own serializer, so Dates survive. JSON is escaped for `<script>` (`<`, `>`,
  `&`, U+2028/2029 as `\uXXXX`). When there is no data to inline, the server adds a one-line
  script that starts `/api/auth/get-session` while the bundle downloads; `fetchSession`
  (`src/lib/session.ts`) uses that answer once.
- Admin HTML responses are `Cache-Control: private, no-store` and `Vary: Cookie` (inlined or
  not). `/login` and the other no-shell pages keep `no-cache` and are unchanged.
- `index.html` is **not** edited: the server inserts before `</head>`. The Vite dev server does
  not inline (no serve.ts), so on localhost:3300 with `vite` only the localStorage half shows.

## Round trips before the shell paints

- Before: HTML → JS bundle → `get-session` → (`organization/list` + batched `store.shell`/`store.origin`)
  = 2 serial API round trips after the bundle, plus the HTML and bundle.
- First visit now (server answers within 300 ms): **0 API round trips from the browser**; the
  server does 1 parallel upstream round (plus one replay when api-rs hands `store.shell` back).
  Serial chain: HTML (carries the shell) → bundle → paint.
- First visit, server too slow / failed: get-session starts during the bundle download, then 1
  more round (stores + shell): at most 2, the first overlapped with the bundle.
- Repeat visit with a kept copy: **0** before paint; the fresh read (2 serial) runs after.

## Tests (vitest, `apps/admin-spa`)

`src/lib/shell-inline.test.ts`, `src/lib/shell-prefetch.test.ts`, `src/lib/shell-cache.test.ts`:
escaping of hostile store names, Dates round trip, no-head page, path filter; parallel reads with
the cookie, no token in the page, Sec-Fetch not forwarded, signed out (no cookie: no calls;
`null` session; 401) → no inline, timeout → null with reads aborted, stores failing → null,
`store.shell` failing → shell null, no active store, api-rs hand-back replay, page-load detection;
cache strip / read / expiry / version / broken / user and store mismatch / storage throwing,
seeding order (inline fresh, kept copy stale), sign-out clears (query and session signal),
signed-out kept copy redirects, nothing on `/login`.

## To check on localhost / dev

- `bun run build` then `bun run serve` with `ADMIN_API_URL` pointing at api-rs: view source of
  `/orders` shows `id="shell-data"`; the sidebar never shows the skeleton; `/login` has no data.
- Sign out, sign back in as another member: no flash of the first member's stores.
- Switch store: the page reloads with the new store (kept copy was cleared by the switch).
