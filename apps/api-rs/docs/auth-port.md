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
| step-up (`account.*` oRPC, `packages/auth/src/step-up.ts`) | sensitive actions | verification, passkey | verification, `session.reauthenticated_at` |
| invites (`staff.invite`, `invitations.accept` oRPC → `auth.api.createInvitation/acceptInvitation`) | Staff page, accept page | invitation, member | invitation, member, **sends email** |

Blocked in the admin route (`lib/auth-paths.ts`) and therefore never answered by Rust either:
`/organization/create`, email change, `/update-user`, `/list-sessions`, account linking, token
routes.

## Order and state

1. **Session read** (get-session): done. Cookie cache verified like TS; one extra indexed read so
   a signed-out session stops at once (TS trusts the cache up to 5 minutes; deliberate).
2. **Sign-out**: done.
3. **Email OTP verify** (`/sign-in/email-otp`): done, incl. attempts (3), expiry, the global
   expired-row cleanup Better Auth does, new user, unverified user, sign-in log.
   **Send stays in TS** (falls back): the code goes out through the platform SES/Resend account,
   and api-rs has no HTTP client or AWS signing. Rust can verify a code TS sent (same row format).
4. **Organizations**: list and set-active done (incl. "not a member" clearing the active org).
5. **Passkeys**: list, rename, delete, both options steps done. The **verify steps stay in TS**:
   they need CBOR + ES256/RS256/EdDSA signature checks (a WebAuthn crate, or `p256`/`rsa`/`ed25519`).
   Options made in Rust are verified by TS unchanged (same cookie, same verification row).
6. **Invites**: not ported (oRPC procedures; `staff.invite` sends email; `invitations.accept` is
   portable next, no email).
7. **Google**: not ported (token exchange over HTTPS, `encryptOAuthTokens` needs XChaCha20-Poly1305).
8. **Reviewer**: done.
9. **Step-up**: not ported (OTP send = email; passkey = WebAuthn crypto as in 5).

Rate limits: Better Auth's own limiter runs only in production with a believed client IP
(`TRUSTED_PROXY=cloudflare`); Rust keeps it in Dragonfly (`ba/limit.rs`, fixed window per
`ip|path`). The admin route's OTP-send and Google-start limits stay in the Next route (both
endpoints fall back to TS anyway).

## Env (api-rs)

| Env | What |
| --- | --- |
| `ADMIN_URL` | Better Auth `baseURL`; unset → every `/api/auth/*` falls back. |
| `AUTH_SECRET` | the admin's secret (already needed for `/api/rpc`). |
| `AUTH_TRUSTED_ORIGINS` | extra exact origins, comma separated (dev: `http://localhost:3300`). |
| `PASSKEY_RP_NAME` | `siteConfig.brand.name`; unset → register options fall back. |
| `REVIEWER_LOGIN_EMAIL`, `REVIEWER_LOGIN_PASSWORD` | both, or the reviewer route falls back. |
| `TRUSTED_PROXY`, `NODE_ENV`, `REDIS_URL` | rate limiter (see above). |

## Parity

`tools/auth_parity.ts` (two DB copies of `commerce_apirs`, made-up `@example.test` users, a
made-up secret, no email, no Google): 44 cases plus 6 cross checks (TS cookie on Rust, Rust
cookie on TS, both cookie caches, a TS-sent code verified by Rust, Rust sign-out ending a TS
session). Compares status, body, empty body, Set-Cookie (decoded `session_data` payload
included), and the auth rows.

```sh
cd packages/api
API_RS_BIN=<debug api-rs.exe> bun --no-env-file ../../apps/api-rs/tools/auth_parity.ts
AUTH_PROBE=1 bun --no-env-file ../../apps/api-rs/tools/auth_parity.ts   # TS answers only
```

api-rs listens on 4654 for the sweep (`API_RS_AUTH` to change).
