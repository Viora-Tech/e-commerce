# api-rs: Google Search Console (`searchConsole.*`), unswept

Branch `rust-move`. New file `apps/api-rs/src/procs/search_console.rs`; routes in `kit_routes.rs`.

## What Rust answers

All 11 procedures: `view`, `connectStart`, `connectComplete`, `disconnect`, `properties`,
`chooseProperty`, `refresh`, `report`, `sitemaps`, `submitSitemap`, `product`.

- The OAuth `state` is signed like TS (`HMAC-SHA256("search-console-oauth:" + SETTINGS_SECRET)`
  over the base64url JSON `{storeId, n, exp}`, 30 minutes), and the PKCE verifier is derived the
  same way (`"search-console-pkce:" + secret` over the nonce). Either side can finish what the
  other started.
- `chooseProperty` and `refresh` run the same sync as the worker inside the request's
  transaction: a token refresh, then the 11 Search Analytics queries. Rust sends the queries one
  after another in TS's order (TS sends them all at once). It sends every query even after one
  fails, so Google sees the same requests, and the first failure in order is saved as
  `lastError` (`reconnect` when Google dropped the access).
- `Date.parse` of the app's own ISO fields and "today in Pacific time" (US DST rules, no tz
  crate) are done by hand.

## Hand-backs (TS answers)

- Bad input (zod) and no `SETTINGS_SECRET`.
- A saved token whose blob only TS can judge (`decrypt_secret` Err). For connect and disconnect
  this is checked before any call to Google.
- A Google answer that TS would trip over: `null` JSON, or a field of the wrong type (a
  non-text `access_token`/`scope`/`id_token`/`siteUrl`/row key, a list that is not a list, an
  odd sitemap count). Note: on `connectComplete`, an odd token answer hands back after the
  one-time code has been used.
- An `ADMIN_URL` set to an empty string, and a `refreshedAt` that is not ISO.

## Env overrides added to TS

In `packages/plugin-search-console/src/google.ts`, `GOOGLE_OAUTH_BASE_URL` (token and revoke)
and `SEARCH_CONSOLE_BASE_URL` (the API) move the hosts. The defaults are still Google's hosts.
Rust reads the same two variables.

## Parity

- `apps/api-rs/tools/fake_google.ts` fakes Google: the token endpoint (code exchange and
  refresh), revoke, sites, searchAnalytics, sitemaps list and submit. It is mounted under
  `/google` in `fake_outside.ts`.
- Sweep section: `PW_ONLY=outside-gsc`. It masks the authorize URL's `state` and
  `code_challenge` to valid/invalid and ok/bad.
- Not run yet. The paths are not in `ported.ts`.
