# api-rs: the admin's plain Next routes (31 Dec 2026)

Branch `feat/api-rs-routes`. New `apps/api-rs/src/next_routes/`: Rust copies of some of the admin's
non-oRPC route handlers. **All off.** Each group answers only when it is named in `API_RS_ROUTES`
on api-rs (comma-separated, or `all`); otherwise, and whenever Rust cannot answer exactly like TS,
the answer is the usual hand-back (`501`, `x-api-rs: fallback`) and the admin-spa server
(`apps/admin-spa/scripts/serve.ts`) replays the request on the Next admin. Nothing was done on a
hand-back.

| Group | Routes | What Rust runs |
| --- | --- | --- |
| `label` | `GET /api/shipments/{id}/label` | `shipments.label` through `crate::run` (same session, membership, permission, store transaction as `/api/rpc`), then the PDF inline, or `labelProblemPage` (409/424/404/422, HTML or JSON, English or Hindi from `admin_locale`), 401 `Unauthorized`, 403 `Forbidden`. |
| `oauth` | `GET /api/apps/google-search-console/oauth/callback`, `GET /api/apps/razorpay/oauth/callback` | `searchConsole.connectComplete` / `payments.razorpayOAuthComplete` (already ported; state check, code exchange and saved rows are theirs), then the 307 back to the app's Settings / Settings → Payments with `connect=…`. Needs `ADMIN_URL` on api-rs (else hand-back). |
| `meta-deletion` | `GET /api/platform/meta/deletion` | `isDeletionCode` (HMAC-SHA256 `meta-deletion:<SETTINGS_SECRET>`, first 16 base64url characters, constant-time). Needs `SETTINGS_SECRET`. |
| `uploads` | `PUT /api/uploads`, `GET /uploads/{*key}` | The local storage provider: session cookie, organization → store, 60 per 5 min per organization (same Redis key and window as TS), key/type/permission/pending-media checks, size cap while reading (10 MB images, 100 MB mp4), the file; reads with the same headers. Needs `REDIS_URL` for PUT and an absolute storage folder (`LOCAL_STORAGE_DIR`, or relative under `LOCAL_UPLOAD_ROOT`), and the admin's disk. |

`rls_gate` in `main.rs` now also holds `/api/shipments/*`, `/api/apps/*` and `/api/uploads` while
the database login is not row-level-security safe.

## Switching one on (owner decides)

1. api-rs runs behind the admin-spa server (`ADMIN_API_URL` = api-rs, `ADMIN_FALLBACK_URL` = Next
   admin), or another proxy that replays `501 x-api-rs: fallback` on the Next admin.
2. Add the group to `API_RS_ROUTES` on api-rs, e.g. `API_RS_ROUTES=meta-deletion,label`.
3. `oauth`: the redirect addresses registered at Google and Razorpay stay `<ADMIN_URL>/api/apps/…`,
   so the host serving `ADMIN_URL` must be the one in front of api-rs.
4. `uploads`: only where api-rs sees the same folder as the admin (same host or shared volume) and
   the folder is absolute. Production stores on R2 do not use these routes at all.

## Not ported (TS answers, nothing routed)

- `/api/channels/[provider]/callback` (Meta/Google sales channels, Meta ads results): needs
  `completeChannelConnect` (Meta Graph and Merchant Center discovery, catalog creation, WhatsApp
  link, `linkPlatformAccount`, channel states), `completeMetaAdsConnect`, and the BullMQ
  `channel-sync` jobs, none of which are in Rust. Days of work with fakes for each partner call.
- `/api/billing/autopay-webhook` (moves money): stopped on purpose, questions below.
- `/api/github/webhook`: the signature check is small, but a signed delivery runs
  `applyGithubChange` (GitHub API for closing commits, release marking) and
  `notifyBugReportUpdate` (email + the store's WhatsApp channel), and the route keeps an
  in-memory delivery-id set and rate limiter that a second process would not share.

### AutoPay webhook: questions before porting

1. `billCharge` runs `createPlanBill` and `applyPaymentStatus` in separate transactions across two
   stores with no member session. Rust has both only inside a member's `Ctx`. Which actor name do the
   activity rows and outbox events get, and is a store-less "system" `Ctx` acceptable?
2. Partial failure: TS gives the `last_payment_id` claim back only when `billCharge` throws. If
   the plan bill committed but `applyPaymentStatus` failed, TS leaves a bill with an unpaid order
   and the claim released (a retry bills again?). Should Rust copy that, or fix it first in TS?
3. A signed body that is not JSON throws in TS (Next 500, Razorpay retries). Copy the 500?
4. `cancelAtRazorpay` (outside call) for late `active` events and charges on cancelled mandates:
   needs the platform keys in api-rs and a Razorpay fake in tests. OK to give api-rs
   `PLATFORM_RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET`?
5. `sendPlanBillEmail('autopay_failed')`: the copy exists in `mail/copy.rs`; is the Rust platform
   mail sender cleared for billing emails?

## Tests (run 31 Dec)

- Rust: `cargo test --bin api-rs next_routes`: 20 passed (label answers and problem pages incl.
  Hindi and the exact HTML, OAuth outcomes and redirects, deletion codes incl. a MAC computed with
  node:crypto, uploads keys/paths/types/size cap/file headers, folder hand-back).
- Parity, no database: `TS_ROOT=<checkout with node_modules> API_RS_BIN=<api-rs.exe> bun
  --no-env-file apps/api-rs/tools/route_parity.ts`: TS handlers in process against api-rs, 25 of
  25 the same (12 deletion-page cases, 13 `/uploads/*` cases incl. traversal, NUL, backslash,
  svg, mp4, missing, other types). The script refuses to run if `TS_ROOT`'s route files differ.
- Off check: api-rs started without `API_RS_ROUTES` hands back every new route (501
  `x-api-rs: fallback`).
- Not run: a database-backed run of label, the OAuth callbacks and `PUT /api/uploads` against a
  local DB copy (the procedures behind label and OAuth were compared in their own rounds; the
  route wrappers and the upload checks are unit tested only).
