# api-rs: small admin API leftovers ported (unused until routed)

Branch `feat/api-rs-small-leftovers`. Four things only the Next admin answered now have a Rust
copy in `apps/api-rs`. Nothing a merchant sees changes: none of them is routed to api-rs yet.

## What moved

1. **`platform.rustHandbacks`** (`procs/platform_rs.rs`): same guard as the other console reads
   (cookie session, `PLATFORM_ADMIN_EMAILS`, passkey session, owner connection), Zod's input rules
   (`days` whole number 1 to 90, `service` `api-rs` | `storefront-rs`, else hand back), the two
   `listRustHandbacks` queries in one READ ONLY owner transaction, `{ rows, totalHits, total }`,
   then the `rustHandbacks.list` access-log row with TS's `describe` target (`days=7 service=…`).
2. **`platform.overview`** (`procs/platform_overview.rs`): `platformOverview`'s five queries
   (stores, sales today/7/30 days in IST, plans and MRR with `Math.round` of yearly/12, bills,
   outbox), the 13 watched BullMQ queues read straight from Redis like BullMQ 5.81.5
   (`bull:<queue>:wait|active|delayed|failed|paused`, the oldest waiting job from the list's tail
   with up to 5 skips of ids without a hash, `Job.fromJSON`'s JSON fields checked, `parseInt`
   timestamp; any Redis failure → `queues: null` like TS's `.catch`), and GitHub's search API
   with TS's address, headers and five-second limit (`openReports`, null on any bad answer). Then
   the `overview.read` row. Reads never write to Redis (BullMQ's scripts pop an old v4 marker;
   here it is skipped, same numbers).
   - Hands back to TS when api-rs has no `REDIS_URL` (redis:// only) or no `GITHUB_ISSUES_TOKEN`,
     or `GITHUB_ISSUES_REPO` is not `owner/name`: only TS could know those answers. So to answer
     in Rust, api-rs needs the same `REDIS_URL`, `GITHUB_ISSUES_TOKEN` and `GITHUB_ISSUES_REPO`
     as the admin.
3. **`GET /api/health`** (`main.rs`): `{ "ok": bool, "db": bool }`, 200 or 503, from one
   `select 1`, like `apps/admin/src/app/api/health/route.ts`. `/healthz` stays as it was.
4. **`GET /api/apps/gst-invoices/fonts/{*file}`** (`procs/pdf_font.rs` `serve_preview_font`):
   only the 13 files of the invoice font table, `font/ttf`,
   `public, max-age=31536000, immutable`; any other name is 404 "Not found". The folder is found
   like the PDFs find it (`INVOICE_FONTS_DIR`, else `packages/invoices/fonts` above the working
   folder). No folder or an unreadable file → `501 x-api-rs: fallback` (TS would answer 500).

## Routing: what would switch each on

- Next admin (production today): only procedures listed in `API_RS_PATHS` go to api-rs
  (`apps/admin/src/lib/api-rs/forward.ts`). Add `platform.rustHandbacks` and/or
  `platform.overview` there. The admin never forwards `/api/health` or the fonts route.
- admin-spa `scripts/serve.ts` with `ADMIN_API_URL` = api-rs: every `/api/*` goes to api-rs first;
  501 fallbacks and non-RPC 404s are replayed on `ADMIN_FALLBACK_URL`. In that setup all four
  answer from Rust as soon as this code runs (the RPC two only for staff; `/api/health` and the
  fonts give the same bytes TS gives).
- Docker health checks still call the admin's own `/api/health`; point an api-rs probe at it only
  if wanted.

## Tests

- Rust unit tests: `platform_rs::tests` (input like Zod, `describe` target),
  `platform_rs::overview::tests` (MRR rounding, `parseInt`, `Job.fromJSON` checks, search URL
  encoding, BullMQ keys, `openReports` against a one-shot local fake HTTP server: address,
  headers, 7 / 403 / text count / not JSON), `pdf_font::tests` (unlisted and `..` names 404, a
  listed font comes back byte for byte with TS's headers), `tests::api_health_body_like_the_admin`.
- Parity (`tools/parity_writes.ts`, `PW_ONLY=store5`): two `platform.rustHandbacks` cases on
  seeded `storefront-rs` rows (api-rs writes its own `api-rs` rows during a run, so those are
  left out), removed afterwards; the overview case now expects a hand-back without Redis/GitHub on
  api-rs. Written, not run here (it needs api-rs running and the `commerce_apirs` copy).

## Gaps

- Overview queue reads are one connection, one round trip at a time (TS asks the 13 queues at
  once); each round trip has api-rs Redis's 1.5 s limit, ioredis has none.
- `Job.fromJSON` is checked for JSON in `data`, `opts`, `progress`, `parent` only.
