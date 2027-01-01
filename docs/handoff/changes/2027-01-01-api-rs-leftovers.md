# api-rs: two input fixes and the list of what still goes to TS

Branch `feat/api-rs-finish`.

- The zod program runner (`src/procs/zparse.rs`) let a missing `z.unknown()` / `z.any()` key
  through; zod 4 refuses it ("nonoptional"). Now it refuses too, so TS's exact 400 is given
  (seen on `cartUpsell.saveDraft {}`, which answered "Install the Cart drawer app first").
- `platformApps.whatsappMessages` with no input answered rows; TS answers 400 (`z.object()` is
  not optional). Fixed.
- Activity rows for `ai.writeProduct`, `ai.bulkWrite`, `ai.cancelBulk` and the other `PATH_AREA`
  paths were filed under Settings; TS files them under Products (`areaOf` checks `PATH_AREA`
  first). `writes.rs` `area_of` now does the same.
- `tools/rpc_unrouted.ts` lists the admin procedures api-rs has no Rust answer for at all: 4 of
  1374, all held on purpose (owner's decision): `themes.import.head`, `themes.import.render`,
  `themes.import.shopify` (Liquid theme import) and `marketing.emailTemplates.starters` (MJML
  thumbnails).
- The two OAuth metadata documents are answered by api-rs in group `mcp`:
  `GET /.well-known/oauth-authorization-server` and
  `GET /.well-known/oauth-protected-resource/api/mcp/{store}` (`mcp.rs`;
  `tools/oauth_meta_parity.ts`: 5 same). The admin-spa proxy must send `/.well-known/*` to
  api-rs for the switch-off.
- Plain Next routes still only in TS, each handing back (or not routed) on purpose:
  - `/api/billing/autopay-webhook`: outside this job (owner's AutoPay answers, separate job).
  - `/api/oauth/register`, `/api/oauth/token`, `/api/oauth/revoke` (MCP OAuth): they issue and
    revoke access; a port needs its own differential review of the code/PKCE/refresh logic.
  - `/api/mcp/[store]/download`: the signed link runs the file procedure (labels, invoices,
    exports) and streams the file; only the refusals could be copied, the files are TS's.
  - `/api/own-editor/fields`: the theme editor's field manifest is built by TS code per
    app/pack list (`lib/own-editor/field-manifest.ts`); no Rust copy.
  - `/api/apps/shopify-import/launch`, `/oauth/callback`, `/oauth/claim`: Shopify's signed
    launch, the token exchange with Shopify and the sealed install cookie; not started.
