# api-rs: Shopify importer calls (unswept)

- `apps/api-rs/src/procs/kit_writes_shopify_import.rs`: the 19 `shopifyImport.*` calls routed.
  Answered in Rust: `connection`, `testConnection` (legacy token), `appInstall`,
  `startAppInstall`, `connect` (Admin API token), `disconnect`, `createApiRun`, `start`, `stop`
  (running run), `retryRun`, `importRemaining`. The others hand back to TS before any write or
  outside call: `completeAppInstall`, `claimAppInstall`, `createCsvRun`, `preflight`, `status`,
  `importTraffic`, `settingsPreview`, `importSettings`, plus client-credentials connect, non-legacy
  test connection, stopping a waiting run and stale runs.
- `apps/api-rs/tools/shopify_fake.ts`: a local Shopify Admin GraphQL fake (made-up tokens);
  api-rs reaches it through `API_RS_SHOPIFY_FAKE`, TS through a fetch shim.
- Sweep section `PW_ONLY=content12` in `apps/api-rs/tools/parity_writes.ts` (compares the Shopify
  requests and the `{apps}-jobs` queue keys; masks the install URL's signed state).
- Only `cargo check` so far; the content12 sweep has not run.
