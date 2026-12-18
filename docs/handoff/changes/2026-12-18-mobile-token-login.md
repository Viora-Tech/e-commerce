# Token sign-in for the merchant mobile app (Expo)

Straight on `dev`. Migration `0306_mobile_sessions`. Not released.

The Expo merchant app signs in with the same email code as the web admin, but gets tokens
instead of a cookie. With `Authorization: Bearer <access token>` every admin procedure works
exactly as for a cookie session: same user, same active store, same roles, permissions and
approvals. Cookie sign-in is unchanged.

## How the app calls it

- **Base URL:** the admin's own address plus `/api/rpc` (production: `<ADMIN_URL>/api/rpc`;
  on the owner's PC from a phone: `http://<PC LAN IP>:3200/api/rpc`). It is the same oRPC
  endpoint the web admin uses, so `createApiClient(url, headers)` from `@commerce/api/client`
  works in Expo. Batching (`{ batch: true }`, `/__batch__`) works too.
- **Headers:** `Authorization: Bearer kmm_at_…` on every call after sign-in. No cookies. A
  native app sends no `Sec-Fetch-Site`, so the route's cross-origin guard lets it through.
- **Tokens:** access token `kmm_at_` + 43 chars (32 random bytes), lives 15 minutes. Refresh
  token `kmm_rt_` + 43 chars, lives 60 days, and every refresh starts a new 60 days. Keep both
  in `expo-secure-store`, never in AsyncStorage or logs.

### Endpoints (`mobileAuth.*`, `packages/api/src/routers/mobile-auth.ts`)

| Call | Auth | Input | Output |
| --- | --- | --- | --- |
| `mobileAuth.requestCode` | none | `{ email }` | `{ sent: true }` |
| `mobileAuth.verifyCode` | none | `{ email, otp: '123456', deviceName? }` | `{ tokenType: 'Bearer', accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, user: { id, email, name }, activeOrganizationId }` |
| `mobileAuth.refresh` | none | `{ refreshToken }` | `{ tokenType, accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt }` |
| `mobileAuth.signOut` | Bearer | none | `{ ok: true }` |
| `mobileAuth.stores` | Bearer | none | `{ activeOrganizationId, stores: [{ organizationId, name, slug, logo, role, hasStore }] }` |
| `mobileAuth.switchStore` | Bearer | `{ organizationId }` | `{ activeOrganizationId }` |

Dates come back as `Date` through oRPC. `verifyCode` puts a member of exactly one store straight
into it; with several stores (or none) `activeOrganizationId` is `null` and the app shows
`stores` and calls `switchStore`. `switchStore` refuses a store the member is not in
(`FORBIDDEN`), same membership check as the web. `me` and every other admin call work with the
Bearer header; `me.sessionId` is `mobile:<id>`.

### Errors the app must handle

- Any call, `UNAUTHORIZED` with `data.reason`:
  - `access_expired`: call `refresh` once, then retry the call with the new access token.
  - `invalid_token`: signed out (Sign out, "sign out other devices", or a reused refresh
    token). Go to the sign-in screen.
- `verifyCode`: `UNAUTHORIZED` `data.reason: 'invalid_code'` (wrong or used code).
- `refresh`: `UNAUTHORIZED` with `data.reason: 'refresh_reused'` or `'refresh_invalid'`; both
  mean sign in again.
- `TOO_MANY_REQUESTS` with `data.retryAfterSeconds` on all three sign-in calls.

### Refresh flow

1. Call with the access token. On `access_expired`, refresh, store the new pair, retry.
2. **Only one refresh at a time.** Share one in-flight refresh promise across all calls. A
   refresh token is single-use: sending the same one twice (two calls refreshing at once, or a
   copied token) is treated as theft and signs the phone out (`refresh_reused`).
3. Save the new refresh token before using the new access token, so a crash in between does not
   leave the app holding a spent token.
4. Optionally refresh ahead when `accessTokenExpiresAt` is under a minute away.

## What changed

- `packages/auth/src/mobile-tokens.ts`: issue, check, rotate, revoke, store list and switch
  (`mobileStoresOf`, `switchMobileStore` with the admin's `organizationMembership` check); the
  router itself has no database imports (service-layer sweep allow-lists this one file). Only SHA-256 hashes are
  stored; a found hash is compared again with `timingSafeEqual`. Refresh tokens form a family per
  session; a spent one presented again revokes the session (`revoked_reason = refresh_reused`).
  Spent tokens are kept until their own expiry, then dropped. `last_used_at` is written at most
  every 5 minutes. Tokens are never logged.
- `packages/api/src/procedures/base.ts`: a `Bearer kmm_at_…` header is resolved before the
  cookie; a bad mobile token is refused (no fallback to a cookie). Any other Authorization value
  is ignored, so the cookie path is as before.
- `verifyCode` runs Better Auth's `signInEmailOTP` (same code rules, sign-in log, new email gets
  an account) and then deletes the browser session it opened.
- Rate limits: send code 10 per IP / 5 per email per 10 minutes (same as the web login); verify
  30 per IP / 10 per email per 10 minutes (on top of Better Auth's 3 tries per code); refresh 60
  per IP per 10 minutes. Uses the admin's Redis store.
- Step-up (A5): `packages/auth/src/step-up.ts` stamps and reads `mobile_session.reauthenticated_at`
  for `mobile:` sessions; a fresh sign-in counts as a step-up.
- Account → "Sign out other devices" also revokes every mobile session.
- `mobileAuth` is excluded from the MCP action catalogue (people only).
- Migration `0306_mobile_sessions`: tables `mobile_session` (user, device name, active store,
  access hash + expiry, refresh expiry, created, last used, step-up, revoked at + reason) and
  `mobile_refresh_token` (hash, session, expiry, used at). Platform-level like `session`: no
  `store_id`, no RLS, granted to `app`. Additive only. Applied locally and checked.

## Tests

- `packages/api/test/mobile-auth.test.ts` (13): code → tokens → `me` and `store.current`; only
  hashes stored; wrong code; send-code rate limit; store list and switch, someone else's store
  refused; refresh rotation; reuse revokes the session; `access_expired`; sign out; web "sign
  out other devices"; step-up; cookie path unchanged, other Authorization values ignored, bad
  mobile token never falls back to the cookie. Run here: pass.
- Also run here, passing: api `account`, `account-security`, `reauth`, `step-up-guard`; auth
  `step-up`, `session-attacks`; sweep `mcp-action-docs`. Sweep `service-layer` reports nothing for these files (it
  fails on dev for other, older storefront/worker files). `tsc --noEmit` clean in auth and api.

## Left to do / for the owner to check

- A device list in Account (rows of `mobile_session`) with per-phone sign out: not built.
- If Cloudflare Bot Fight Mode or a challenge is on for the admin host, native requests can be
  blocked: check once the app talks to production.
