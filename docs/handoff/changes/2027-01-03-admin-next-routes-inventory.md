# The Next admin's 27 `route.ts` handlers against api-rs (3 Jan 2027)

Branch `agent-admin` (from `origin/dev` at `31ca2bf13`). The question: what still needs the Next admin
(`apps/admin`) once the new admin (`apps/admin-spa` + `apps/api-rs`) is the only one. The SPA has every
page; what is left is the 27 HTTP route files under `apps/admin/src/app`. This replaces the "Step 7"
list in `2027-01-01-admin-spa-move.md`, which was written before the AutoPay, GitHub webhook,
channels, `/api/v1` writes and OAuth metadata ports (commits `c57d683fb`, `6f1526320`, `293aa8a3a`,
`fa5649208`, `4e867c01c`).

## How a request reaches api-rs today

- Local: `apps/admin-spa/vite.config.ts` proxies `/api` and `/uploads` to `apiTarget`.
- The SPA server `apps/admin-spa/scripts/serve.ts`: everything under `/api/` and `/uploads/` goes to
  `ADMIN_API_URL` (api-rs). With `ADMIN_FALLBACK_URL` set (the Next admin), a `501` with
  `x-api-rs: fallback` is replayed on Next (batch items one by one), and so is a `404` for any path
  outside `/api/rpc/` (a route api-rs does not have). `GET /api/own-editor/fields` is answered by
  `serve.ts` itself (TS, see below).
- In api-rs every plain route is in `apps/api-rs/src/main.rs` (`Router::new()`), the Next-route ports in
  `apps/api-rs/src/next_routes/`, each **off** until its group is in `API_RS_ROUTES` (or `all`); off =
  the hand-back above.
- Production: `deploy/docker-compose.prod.yml` still sends `${ADMIN_DOMAIN}` to the Next admin.

So today nothing breaks for a route api-rs lacks: Next answers it. At switch-off (no
`ADMIN_FALLBACK_URL`), every hand-back and every 404 below becomes a real failure.

## Inventory

Classes: **a** = served by Rust (or outside Next) already; **b** = missing, low-risk; **c** = missing,
sensitive (sign-in, sessions, OAuth tokens, payments, webhook signatures, MCP auth).
"Partial" = the Rust handler answers the listed cases and hands the rest back to Next (501 fallback).

| # | Route (TS file under `apps/admin/src/app/`) | Methods | Class | Rust place (group) | Coverage / what still hands back |
| --- | --- | --- | --- | --- | --- |
| 1 | `api/health/route.ts` | GET | a | `main.rs` `api_health` (always on) | Full: `{ok,db}` 200/503, unit test `api_health_body_like_the_admin` |
| 2 | `api/apps/gst-invoices/fonts/[...file]/route.ts` | GET | a | `procs/pdf_font.rs` `serve_preview_font` (always on) | Full; hands back when the fonts folder is missing (`INVOICE_FONTS_DIR`). One small difference: the 404's content-type is axum's `text/plain; charset=utf-8`, TS's `text/plain;charset=UTF-8` |
| 3 | `api/rpc/[[...rest]]/route.ts` | GET, POST | a | `main.rs` `rpc_post` / `rpc_get` / `rpc_batch`, `procs/*` | Partial: unported procedures and the hand-back list (e.g. `shopifyImport.completeAppInstall` / `claimAppInstall`, `kit_writes_shopify_import::kept_on_ts`) go to TS; single GET hands back |
| 4 | `api/inbox/stream/route.ts` | GET | a | `procs/inbox_stream.rs` | Full (one subscriber per stream instead of TS's shared one; falls back to `503 poll`, no Next needed) |
| 5 | `api/auth/[...all]/route.ts` | GET, POST | a (partial, sensitive) | `ba/` (`ba/routes.rs`) | get-session, sign-out, sign-in code, organization list/set-active, passkeys, Google sign-in, reviewer password sign-in. Every other Better Auth path answers 501 fallback (`docs/auth-port.md`) |
| 6 | `api/shipments/[id]/label/route.ts` | GET | a | `next_routes/label.rs` (`label`) | Full; a procedure hand-back hands the route back |
| 7 | `api/apps/google-search-console/oauth/callback/route.ts` | GET | a | `next_routes/oauth.rs` `search_console` (`oauth`) | Full (procedure `searchConsole.connectComplete` in Rust) |
| 8 | `api/apps/razorpay/oauth/callback/route.ts` | GET | a | `next_routes/oauth.rs` `razorpay` (`oauth`) | Full (procedure `payments.razorpayOAuthComplete` in Rust) |
| 9 | `api/platform/meta/deletion/route.ts` | GET | a | `next_routes/meta_deletion.rs` (`meta-deletion`) | Full; hands back without `SETTINGS_SECRET` |
| 10 | `api/uploads/route.ts` | PUT | a | `next_routes/uploads.rs` `put` (`uploads`) | Full, but only when the storage folder resolves absolute and api-rs sees the same disk as the admin |
| 11 | `uploads/[...key]/route.ts` | GET | a | `next_routes/uploads.rs` `get` (`uploads`) | Same condition as 10 |
| 12 | `api/v1/[[...rest]]/route.ts` | GET, POST | a (partial) | `next_routes/v1.rs`, `v1_list.rs` (`v1-read`, `v1-write`) | Reads ported as reads, writes in `V1_WRITES`, `apiTokenRefusal` 403s. Every GET, unported paths, expired tokens, changes that may need approval hand back |
| 13 | `api/mcp/[store]/route.ts` | GET, POST, DELETE, OPTIONS | a (partial) | `next_routes/mcp.rs`, `mcp.json` (`mcp`) | Transport, bearer auth, rate limit, lists, `searchActions`/`describeAction`, `runAction` refusals and ported reads. Writes/sensitive actions and expired tokens hand back |
| 14 | `.well-known/oauth-authorization-server/route.ts` | GET | a | `next_routes/mcp.rs` `authorization_server` (`mcp`) | Full |
| 15 | `.well-known/oauth-protected-resource/api/mcp/[store]/route.ts` | GET | a | `next_routes/mcp.rs` `protected_resource` (`mcp`) | Full |
| 16 | `api/billing/autopay-webhook/route.ts` | POST | a (sensitive) | `next_routes/autopay.rs` + `procs/billing2/autopay_hook.rs` (`autopay`) | Hands back: body over 1 MiB, no `SETTINGS_SECRET` / `PLATFORM_SALES_STORE_ID`, `STOREFRONT_URL` not a URL, signed body not JSON, and the reasons `autopay_hook` returns |
| 17 | `api/channels/[provider]/callback/route.ts` | GET | a (partial) | `next_routes/channels.rs` (`channels`) | Every outcome before the partner call. With a code and a member (the real connect: Meta Graph / Merchant Center, catalog, WhatsApp link, `channel-sync` / `meta-ads` jobs) hands back |
| 18 | `api/github/webhook/route.ts` | POST | a (partial) | `next_routes/github.rs` (`github-webhook`) | Signature, rate limit, seen ids, replies, status moves. No secret, a report becoming `fixed`, a release with fixed reports hand back |
| 19 | `api/dev/otp/route.ts` | GET | a | `ba/devotp.rs` (dev only: off unless the dev email provider and `DEV_LOGIN_OTP=1`, like `lib/dev-otp.ts`) | Full |
| 20 | `api/own-editor/fields/route.ts` | GET | a (TS, outside Next) | none in Rust: `apps/admin-spa/scripts/serve.ts` `ownEditorFields` | Served by the SPA server in TS (session checked via api-rs `/api/auth/get-session`). Not portable to Rust: `fieldManifest` runs the React/Puck section configs (`createBlocksConfig`). At switch-off, move `apps/admin/src/lib/own-editor/field-manifest.ts` (imported by path from `serve.ts`) out of `apps/admin` |
| 21 | `api/oauth/register/route.ts` | POST, OPTIONS | c | would be `next_routes/mcp_oauth.rs` (new group, e.g. `mcp-oauth`) | Missing |
| 22 | `api/oauth/token/route.ts` | POST, OPTIONS | c | same | Missing |
| 23 | `api/oauth/revoke/route.ts` | POST, OPTIONS | c | same | Missing |
| 24 | `api/mcp/[store]/download/route.ts` | GET | c | would be `next_routes/mcp.rs` (`mcp`) or `mcp_download.rs` | Missing |
| 25 | `api/apps/shopify-import/launch/route.ts` | GET | c | would be `next_routes/shopify_install.rs` (new group `shopify-install`) | Missing |
| 26 | `api/apps/shopify-import/oauth/callback/route.ts` | GET | c | same | Missing |
| 27 | `api/apps/shopify-import/oauth/claim/route.ts` | GET | c | same | Missing |

**Counts: a = 20 (19 in Rust, 1 in the SPA's TS server; 6 of the Rust ones partial), b = 0, c = 7.**

Every low-risk route is already ported (health, fonts, label, uploads, meta deletion, the two
metadata documents, dev OTP), so this branch ports nothing new in Rust.

## What each sensitive (c) route needs in Rust

All TS lives in `packages/api/src/mcp/oauth.ts`, `packages/api/src/mcp/download-link.ts`,
`packages/plugin-shopify-import/src/app-install.ts` and the core `api-access` service.

- **`/api/oauth/register`** (`handleRegister`): `OPTIONS` 204 with `OAUTH_CORS` (already a constant in
  `next_routes/mcp.rs`). POST: rate limit 20/hour per client IP (`rateLimitKey('oauth-register', ip)`,
  TS falls back to an in-memory store when no Redis store is passed: check what the admin passes before
  matching), JSON body or 400 `invalid_client_metadata`, then `registerOAuthClient` (Zod schema for RFC
  7591 metadata; the 400 text is the joined Zod messages, with `invalid_redirect_uri` when any issue is on
  `redirect_uris`: needs the `zodish` messages byte for byte), insert into the OAuth client table, 201 with
  the client (secret generated and stored hashed per core). Unknown errors are 500 in TS.
- **`/api/oauth/token`** (`handleToken`): form or JSON body (`formOf`: JSON keeps string values only),
  HTTP Basic credentials (base64, `decodeURIComponent` of both halves), `findOAuthClient` +
  `clientAuthenticates` (public client vs secret compare) else 401 `invalid_client`. `authorization_code`:
  `exchangeAuthCode` (one-time code stored as SHA-256 by `ba/oauth_consent.rs`, 5 minutes, PKCE S256
  check, redirect URI match, issue `kmo_` access + refresh tokens and the grant row). `refresh_token`:
  `refreshOAuthToken` (rotation). `OAuthError` → 400 with its code. Token minting and hashing must match
  `v1::authenticate`'s reading exactly.
- **`/api/oauth/revoke`** (`handleRevoke`): same `formOf`; `revokeOAuthToken` when `token` is present;
  always 200 empty with `OAUTH_CORS`.
- **`/api/mcp/[store]/download`** (`handleMcpDownload`): verify `t` = base64url JSON `{g,s,p,i,e}` + HMAC
  keyed `mcp-download:<SETTINGS_SECRET>` (constant time), Zod shape, not expired → else 410.
  `principalForGrant` (grant → member, scopes, store slug) and slug match → else 403. `areaOf`,
  `classifyAction(p) == 'read'`, the principal's scope for the area → else 403. Then run the read
  procedure as the grant and stream the `File` (name, type, `attachment`, `private, no-store`); any error
  404 `Not found`. Rust needs a "procedure answers a file" path (label.rs already turns
  `shipments.label`'s file into a PDF; the others — invoices, exports — would need the same), and
  must hand back for any procedure not ported.
- **`/api/apps/shopify-import/launch`**: `shopifyAppFromEnv` (`SHOPIFY_APP_CLIENT_ID` /
  `SHOPIFY_APP_CLIENT_SECRET`), `verifyShopifyQueryHmac` (core; not in Rust yet), `normaliseShopDomain`,
  `signInstallState` (HMAC keyed `shopify-app-install:<secret>`, random nonce, 30-minute expiry), the
  authorize URL with `ALL_SCOPE_HANDLES`; anything else redirects to the importer's Connect page. Plus
  `withEvlog` request logging.
- **`/api/apps/shopify-import/oauth/callback`**: no `code`/`state` → Connect `?connect=cancelled`.
  Signed in: `shopifyImport.completeAppInstall` (kept on TS in `kit_writes_shopify_import::kept_on_ts`:
  hmac, state, code exchange with Shopify for an expiring offline token, encrypted save). Signed out:
  `checkInstallCallback`, `exchangeInstallCode` (network call to Shopify), `sealInstallGrant`
  (`encryptSecret`), the `shopify_install_grant` cookie (httpOnly, lax, path `/api/apps/shopify-import`,
  30 minutes, secure on https) and a redirect to `/login?next=…/oauth/claim`.
- **`/api/apps/shopify-import/oauth/claim`**: read the cookie, `shopifyImport.claimAppInstall` (kept on
  TS: unseal, save the token on the member's store), redirect, and delete the cookie.

The three Shopify routes need the two `shopifyImport` procedures ported first; after that the routes
are small (like `next_routes/oauth.rs`). The OAuth and download routes need the core `api-access`
service (clients, codes, tokens, grants) in Rust; `v1::authenticate` and `ba/oauth_consent.rs` already
hold half of it.

## Also checked

- `apps/admin-spa/src/lib/server-page.ts` and `src/shell/server-page-view.tsx` were already deleted on
  dev in `ba22d6e9d` ("drop the Next server-page loader..."); `git grep server-page -- apps` finds
  nothing. Nothing to remove.
- No `lint:rust` script exists in the root `package.json`; no Rust was changed here, so no cargo run.
- Not verified at runtime (no servers, no DB): the partial-coverage lists come from each module's doc
  comment and `main.rs` routing, not from a parity run.
