# api-rs: merchant sign-in (Better Auth compatible) — unswept

Branch `rust-move`. Off: nothing forwards `/api/auth/*` to api-rs yet.

## What changed

- `apps/api-rs/src/ba/` (new): `/api/auth/*` in Rust, compatible with Better Auth **1.7.14**
  (what `packages/auth` pins). Same tables, same signed `better-auth.session_token`, same
  `session_data` cookie cache, same JSON and Set-Cookie order.
  - Answered: `GET /get-session`, `POST /sign-out`, `POST /sign-in/email-otp`,
    `GET /organization/list`, `POST /organization/set-active`, `GET /passkey/list-user-passkeys`,
    `POST /passkey/update-passkey`, `POST /passkey/delete-passkey`,
    `GET /passkey/generate-authenticate-options`, `GET /passkey/generate-register-options`,
    `POST /sign-in/reviewer-password`, and (second round) `POST /email-otp/send-verification-otp`,
    `POST /passkey/verify-registration`, `POST /passkey/verify-authentication`,
    `POST /sign-in/social`, `GET /callback/google`.
  - Step-up oRPC `reauth.status`, `reauth.sendOtp`, `reauth.passkeyOptions`, `reauth.verify`
    (`ba/stepup.rs`, one hook in `main.rs` `run()`).
  - New crates (owner approved): `reqwest` (SES/Resend/Google), `ring` (WebAuthn signatures),
    `chacha20poly1305` (Google token encryption), `redis` (added in the same Cargo commit).
  - Still TS (`501 x-api-rs: fallback` before writing): invites, `change-email` codes, dev-mode
    email, attestation formats other than `none`, and any body Zod would refuse.
- `apps/api-rs/src/main.rs`: `mod ba` and the `/api/auth/{*rest}` route.
- Shared helpers: `procs::writes` module and `NEW_ID_SQL` made `pub(crate)` (used for
  `member_sign_in` ids); `auth::sign` / `auth::verify_signed` reused for cookie signing.
- `apps/api-rs/tools/auth_parity.ts` (new): TS vs Rust on two copies of `commerce_apirs`, with
  a file fake for email, a local fake Google token server and a software passkey.
- `apps/api-rs/tools/render_auth_emails.ts` (new) writes `src/ba/emails/login_code.json`.
- Docs: `apps/api-rs/docs/auth-port.md`, section in `apps/api-rs/docs/plan.md`.

## Invites and parity fixes (25 Dec, later)

- `apps/api-rs/src/ba/invites.rs` (new): `staff.invite` (store write through
  `kit_routes_writes`, sends `staff_invite` via `mail.rs`, template
  `src/ba/emails/staff_invite.json` from `tools/render_auth_emails.ts`) and `invitations.accept`
  (hooked in `main.rs` `run()`).
- 401s from the session middleware now clear a bad session cookie like TS; empty and redirect
  answers carry `content-type: application/json`; passkey sign-in checks the challenge cookie
  before reading the answer and answers 401 for a bad signature (simplewebauthn's
  `verified: false`).
- Parity tool: random ids/challenges/state masked and rows sorted after masking, redirects not
  followed, the plugin's real cookie name, Rust hand-backs on `/api/rpc` replayed through TS on the
  RS copy, invite cases and the invite email compared to TS's render. Run on a debug build:
  97 same, 0 different, 6 handed back.

## Security review fixes (26 Dec)

- A trailing slash is better-call's bare 404 (it used to reach the route and skip the per-email
  limit); limits key on the path without the slash.
- `ba/limit.rs` now also enforces the admin route's limits (code send 10 per IP + 5 per email,
  Google start 20 per IP, per 10 min; shared keys with the Next route); no IP → shared bucket;
  no Redis or a Redis error → TS answers.
- Expired passkey challenges are refused; CBOR lengths capped by the bytes left; the session is
  checked before a registration body is parsed; the step-up code is uniform
  (`random_string(6, digits)`); `auth.rs` reads only the `__Secure-` cookie on an https admin;
  fallback reasons no longer carry database/Redis error text.

## Deliberate difference

A valid cookie cache is used only if the session row still exists (one indexed read), so a
signed-out or revoked session stops at once in Rust; TS trusts the cache for up to 5 minutes.

## Not done yet

- The differential security review.
- Turning `API_RS_AUTH=1` on for the live admin (off by default).

## Forwarder and last hand-backs (26 Dec)

- The admin's `/api/auth/*` route forwards to api-rs when `API_RS_URL` + `API_RS_AUTH=1` are set
  (`forwardAuth` in `apps/admin/src/lib/api-rs/forward.ts`, tests in `auth-forward.test.ts`):
  Rust's answer passed through exactly; fallback → TS without counting the route limits twice;
  a change that may have reached Rust is never re-run in TS (503 instead).
- Rust now answers the bad-body / bad-email zod messages (TS's exact text), `change-email`'s
  "Invalid OTP type", invite input errors (oRPC "Input validation failed"), and an invitation
  with no recorded role (system roles seeded, Staff granted).
