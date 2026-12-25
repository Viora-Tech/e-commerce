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

## Deliberate difference

A valid cookie cache is used only if the session row still exists (one indexed read), so a
signed-out or revoked session stops at once in Rust; TS trusts the cache for up to 5 minutes.

## Not done yet

- Build + parity sweep (the coordinator runs one combined build and test), then fixes, then the
  differential security review.
- Forwarding `/api/auth/*` from the admin route / SPA server to api-rs (not written).
