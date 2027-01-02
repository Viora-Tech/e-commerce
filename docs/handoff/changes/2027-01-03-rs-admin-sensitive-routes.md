# Rust API: the last admin-only sensitive routes (off by default)

Branch `agent-admin-auth`. The 7 HTTP routes that only the Next admin served now have Rust versions
in `apps/api-rs`. Each group is **off** unless its switch is exactly `1`. While a switch is off,
the route hands back to Next (`501` + `x-api-rs: fallback`) and nothing changes.

| Switch | Routes | Files |
| --- | --- | --- |
| `RS_ADMIN_OAUTH=1` | `POST /api/oauth/register`, `/api/oauth/token`, `/api/oauth/revoke` (+ `OPTIONS`) | `next_routes/admin_oauth.rs` |
| `RS_ADMIN_MCP_DOWNLOAD=1` | `GET /api/mcp/{store}/download` | `next_routes/mcp_download.rs`, `next_routes/v1.rs` (`principal_for_grant`) |
| `RS_ADMIN_SHOPIFY_INSTALL=1` | `GET /api/apps/shopify-import/launch`, `/oauth/callback`, `/oauth/claim`, plus the `shopifyImport.completeAppInstall` / `claimAppInstall` procedures | `next_routes/shopify_install.rs`, `procs/shopify_app_install.rs` |

## What each one does

- **OAuth** (packages/api/src/mcp/oauth.ts, core api-access/service.ts): dynamic client registration
  (zod rules, 20 an hour per IP in Redis), code exchange with PKCE S256, refresh with rotation,
  revoke. Tokens, codes and secrets are stored as sha256 only. Deliberate differences: the code row
  and the grant are read `FOR UPDATE`, so two requests with the same code or refresh token cannot
  both win.
- **MCP download** (packages/api/src/mcp/download-link.ts): the signed 10-minute link (HMAC keyed
  `mcp-download:<SETTINGS_SECRET>`), the grant still valid and on the same store, a read the grant's
  areas allow, then the file as an attachment (`private, no-store`). 410/403/404 with TS's text.
  A procedure error or an unported read hands back.
- **Shopify install** (plugin-shopify-import app-install.ts): Shopify's query hmac, the signed
  state, the one-time code exchange, the sealed `shopify_install_grant` cookie for a signed-out
  install, the claim after sign-in. Once the code is spent nothing hands back. Deliberate
  difference: a claimed grant is marked used in Redis for 30 minutes, so a copied cookie cannot
  connect the shop again.

## Review findings (differential-review, one per group)

- OAuth: race on code reuse and refresh replay fixed with row locks; a redirect URI without `:` is
  now refused like zod. Pre-existing, not changed: `ba/oauth_consent.rs` counts zod `max` in UTF-16
  units while the repo's zod counts code points (low impact). Revoke does not check the client
  (same as TS).
- MCP download: the kind/area check was pulled out and tested. TS quirk kept: a link made for a call
  with no input never works (410), in TS as well.
- Shopify install: procedures were first not behind the switch (fixed); sessions Rust cannot judge
  the same way (an Authorization header, or only the cookie cache) hand back; the login address is
  checked before the code is spent. Left: if Shopify's token endpoint ever answers a redirect,
  Rust hands back and Next repeats the request.

## Before switching on

1. `cd apps/api-rs` and run `cargo test admin_oauth`, `cargo test mcp_download`, `cargo test shopify` (local fakes; no
   network).
2. On the test server with a real MCP client (Claude): turn on `RS_ADMIN_OAUTH=1`, connect, refresh
   after an hour, disconnect; check `x-api-rs` is not `fallback` on `/api/oauth/*`.
3. `RS_ADMIN_MCP_DOWNLOAD=1`: ask the MCP for a file (a shipping label); open the link, then again
   after 10 minutes (410).
4. `RS_ADMIN_SHOPIFY_INSTALL=1` needs `REDIS_URL`, `SETTINGS_SECRET`, `ADMIN_URL` and the
   `SHOPIFY_APP_CLIENT_*` pair on api-rs. Install the app from the Connect page signed in, and once
   from Shopify while signed out (sign in, then it should land on Connect with `connect=connected`).

## Left

- Nothing was run against a database, Redis or Shopify here: the flows are unit-tested with fakes.
- Next is still needed until all three switches are on and checked on the test server.
