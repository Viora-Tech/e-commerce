# Merchant sign-in in Rust (`src/ba`)

Status: **written, compiles (`cargo check`), not yet built or swept** (25 Dec 2026). Off: nothing
calls `/api/auth/*` on api-rs until the admin (or the SPA's server) forwards to it.

## Goal

Answer Better Auth's `/api/auth/*` routes from api-rs, compatible with Better Auth **1.7.14**
(the version `packages/auth` pins, not 1.7.6), so TS and Rust can run side by side:

- the same tables: `user`, `session`, `verification`, `passkey`, `member`, `organization`,
  `account`, plus our `member_sign_in` log;
- the same signed `better-auth.session_token` cookie (`<token>.<base64 HMAC-SHA256>`, URI-encoded,
  `__Secure-` on https) and the same `session_data` cookie cache (compact strategy, 5 minutes);
- the same JSON bodies and Set-Cookie lines (order and attributes).

Checked against the source in `node_modules/.bun/better-auth@1.7.14…` (cookies/index, session
routes, email-otp plugin, organization crud-org, internal adapter), `better-call@1.4.4` cookies
and `@better-auth/passkey@1.7.14`, and against TS answers captured with
`tools/auth_parity.ts` in `AUTH_PROBE=1` mode.

## What the admin and the SPA call

| Endpoint | Caller | Reads | Writes |
| --- | --- | --- | --- |
| GET `/get-session` | SPA `lib/session.ts`, admin `authClient.getSession`, every server render via `auth.api.getSession` | session + user (cookie cache first) | refresh: `session.expires_at/updated_at`; expired: delete row |
| POST `/sign-out` | user menu, delete-account, accept-invitation | session | delete session |
| POST `/email-otp/send-verification-otp` | login form, invitation sign-in | user | `verification` (`sign-in-otp-<email>`, `<code>:0`), **sends email** |
| POST `/sign-in/email-otp` | login form, invitation sign-in | verification, user | consume code / attempts, create user, unverified → drop accounts + sessions, new session, `member_sign_in` |
| GET `/organization/list` | SPA store switcher, select-store, shell data | member ⋈ organization | — |
| POST `/organization/set-active` | sidebar, stores page, select-store, onboarding, invitations, app install | member, organization | `session.active_organization_id` |
| GET `/passkey/list-user-passkeys` | Account → passkeys card | passkey | — |
| POST `/passkey/update-passkey`, `/passkey/delete-passkey` | passkeys card | passkey | passkey |
| GET `/passkey/generate-register-options`, `/passkey/generate-authenticate-options` | add passkey, "Sign in with a passkey" | passkey | challenge cookie + `verification` row |
| POST `/passkey/verify-registration`, `/passkey/verify-authentication` | same | verification, passkey | passkey / session |
| POST `/sign-in/social`, GET `/callback/google` | "Continue with Google" | account, user | account (encrypted tokens), user, session |
| POST `/sign-in/reviewer-password` | login form (app-store reviewer) | user | session, `member_sign_in` |
| step-up (`reauth.*` oRPC, `packages/auth/src/step-up.ts`) | sensitive actions | verification, passkey | verification, `session.reauthenticated_at` |
| invites (`staff.invite`, `invitations.accept` oRPC → `auth.api.createInvitation/acceptInvitation`) | Staff page, accept page | invitation, member | invitation, member, **sends email** |

Blocked in the admin route (`lib/auth-paths.ts`) and therefore never answered by Rust either:
`/organization/create`, email change, `/update-user`, `/list-sessions`, account linking, token
routes.

## Order and state

1. **Session read** (get-session): done. Cookie cache verified like TS; one extra indexed read so
   a signed-out session stops at once (TS trusts the cache up to 5 minutes; deliberate).
2. **Sign-out**: done.
3. **Email OTP** (`/sign-in/email-otp`): done, incl. attempts (3), expiry, the global
   expired-row cleanup Better Auth does, new user, unverified user, sign-in log.
   **Send** (`/email-otp/send-verification-otp`): done (`ba/mail.rs`). The platform sender from
   the same env as `platformEmailFromEnv`: SES v2 (SigV4, body as worker-rs) or Resend, with
   `SENDER_EMAIL_FALLBACK` on retryable errors; the words are `src/ba/emails/login_code.json`,
   rendered from the TS template by `tools/render_auth_emails.ts` (it proves the fill-in is
   byte-equal). `formCsrfMiddleware` (Fetch Metadata / Origin) is checked like TS. Bad bodies get
   better-call's `VALIDATION_ERROR` with zod's exact `[body.<key>] ...` text, a bad address
   `INVALID_EMAIL` (zod 4.6.7's email pattern), `change-email` the plugin's "Invalid OTP type".
   Falls back: dev mode (no sender: TS prints the code), non-ASCII emails. The admin route's
   limits are in `ba/limit.rs` (below).
4. **Organizations**: list and set-active done (incl. "not a member" clearing the active org).
5. **Passkeys**: list, rename, delete, both options steps and both verify steps done
   (`ba/webauthn.rs` + `ba/cbor.rs`, following `@simplewebauthn/server` 13.3.3: id/rawId,
   clientData type/challenge/origin/tokenBinding, RP ID hash, user present, backup flags,
   counter, signature over authData ‖ SHA-256(clientDataJSON) with `ring`). Falls back before any
   write: attestation formats other than `none`, keys other than ES256/RS256/EdDSA,
   `createSession` on registration, odd shapes. Options and verify mix freely with TS (same
   cookie, same verification row, now with `"type"` first like the plugin).
6. **Invites**: done (`ba/invites.rs`). `staff.invite` is a store write (`kit_routes_writes`,
   activity row): role checks, staff seats, then Better Auth's `createInvitation` rules (inviter
   member and owner/admin role, already a member, already invited, 100 open invitations), the
   invitation row, the `staff_invite` email through `mail.rs` (template rendered from TS like
   `login_code`, title size by heading length) and `store_invitation`; a refused send gives
   `emailSent: false` like TS. One difference: TS writes the invitation on its own connection,
   Rust inside the store transaction. `invitations.accept` is hooked in `main.rs` `run()` (no
   store scope yet): the service's checks and errors (`missing`, `expired`, `not_pending`,
   `wrong_email`), the store member, Better Auth's `acceptInvitation` (recipient, 50 members,
   accepted, member row, active organization) and `forgetInvitation`, all in one transaction.
   An invitation with no recorded store role seeds the system roles (`seedSystemRoles`: missing
   roles made, grants reset, default approval ticks on a new non-owner role) and grants Staff.
   Bad input gets oRPC's "Input validation failed" with zod's issues (email and uuid patterns).
   Falls back before writing: no platform email sender (dev prints the link), no `store_plan`
   row, Better Auth roles other than owner/admin/member, app or bearer sessions.
   401s from the session middleware keep the cookie clearing the session read set (unknown or
   expired token → the three cookies with `Max-Age=0`), and every answer is labelled
   `application/json`, empty or redirect included, like better-call.
7. **Google**: done (`ba/google.rs`): database state + signed `state` cookie, PKCE, the token
   exchange (`GOOGLE_TOKEN_URL` for tests), the id token's claims, `validateMerchantUserInfo`
   (Google must say verified), linking only to a verified member, `encryptOAuthTokens`
   (XChaCha20-Poly1305, key SHA-256(secret), hex(nonce ‖ ciphertext)), errors redirected like
   `redirectOnError`. Callback URLs are checked like `originCheckMiddleware` (trusted origins,
   safe relative paths).
8. **Reviewer**: done.
9. **Step-up**: done (`ba/stepup.rs`, hooked in `main.rs` `run()` for `reauth.*`): status,
   sendOtp (5 per 10 min, hashed code, 5 tries), passkeyOptions (challenge kept per session),
   verify (OTP: 10 tries per 10 min; passkey with user verification required), stamping
   `session.reauthenticated_at`. Access tokens and app sessions fall back; no Redis → the two
   rate-limited steps fall back.

Rate limits (`ba/limit.rs`, in Dragonfly, keyed on the path without a trailing slash):
- the admin route's own limits, which wrap Better Auth in every environment: sending a sign-in
  code 10 per IP and 5 per email per 10 minutes, "Continue with Google" 20 per IP per 10 minutes
  (same keys and sliding window as core `checkRateLimit`, so the Next route and Rust share one
  budget; with no believable IP the shared `unknown` bucket, like core `clientIp`);
- Better Auth's own limiter in production with `TRUSTED_PROXY=cloudflare` (fixed window per
  `ip|path`); a request without `cf-connecting-ip` uses one shared `no-trusted-ip` bucket instead
  of skipping the limit.
No Redis, or a Redis error, hands the request to TS: a limit is never silently off. A trailing
slash is better-call's bare 404 (after the limiter), never the route. Fallback reasons never carry
database or Redis error text (logged only).

## The admin forwarder

`apps/admin/src/app/api/auth/[...all]/route.ts` sends `/api/auth/*` to api-rs first when
`API_RS_URL` and `API_RS_AUTH=1` are both set (`forwardAuth` in `apps/admin/src/lib/api-rs/forward.ts`).
Rust's answer goes back as sent (status, every `Set-Cookie`, `Location`, body). `x-api-rs:
fallback` → TS answers; when Rust says `x-api-rs-limits: counted` the route skips its own limits
(same Redis keys, no double count). After a timeout only `get-session`, `organization/list` and
`passkey/list-user-passkeys` may run again in TS; every other request (sign-in, codes, passkey
verify, sign-out, the Google callback, challenges) answers 503 "check whether it was saved"
instead. A refused connection or a non-api-rs answer means Rust never ran it: TS answers.

## Parity

`tools/auth_parity.ts` (two DB copies of `commerce_apirs`, made-up `@example.test` users, a
made-up secret, no real email or Google): single-request cases, multi-step flows (passkey
register and sign-in with a software P-256 authenticator, Google start + callback against a
local fake token server, step-up through the TS router in process vs `/api/rpc`), and cross
checks (TS cookie on Rust and back, cookie caches, a TS-sent code verified by Rust, Rust sign-out
ending a TS session, the Rust email byte-equal to TS's render, a Rust-encrypted Google token
opened by TS's `symmetricDecrypt`, staff invite + accept through the TS router vs `/api/rpc`
with the invitation email compared to TS's render). The DB snapshot masks random ids,
challenges, state values and new user ids and sorts after masking, so a random value in one
case does not fail every later case. Compares status, body, empty body, Set-Cookie (decoded
`session_data` included), headers (Location with random state masked) and the auth rows
(account and `reauthenticated_at` included). `AUTH_REDIS_URL` (its own database, e.g.
`redis://127.0.0.1:6379/9`; the tool clears its limit keys there first) gives api-rs Redis for the
rate limits and step-up; without it the code send, Google start and step-up code steps hand back.

```sh
cd packages/api
API_RS_BIN=<debug api-rs.exe> bun --no-env-file ../../apps/api-rs/tools/auth_parity.ts
AUTH_PROBE=1 bun --no-env-file ../../apps/api-rs/tools/auth_parity.ts   # TS answers only
```

api-rs listens on 4654 for the sweep (`API_RS_AUTH` to change).
