# api-rs: email previews and resend invitation (swept 40/40)

Branch rust-move. `cargo build` passes. Swept `PW_ONLY=email1`: 40/40 match, answers 32/32, DB diff 40/40, with the resend cases answered by Rust (`AUTH_MAIL_FAKE`, `PLATFORM_EMAIL_NAME`, `ADMIN_URL` and `AUTH_TRUSTED_ORIGINS` set for api-rs, as `auth_parity.ts` does). Without those env vars the two resend cases hand back and the sweep is 40/40 with the fallback.

## What I found

- The store's emails are React Email (TSX), not MJML. MJML is only the campaign builder's visual
  designs (mjml 5.4.1, then sanitize-html).
- So the `mrml` crate (approved 26 Dec) was not added. It copies MJML 4; it cannot give the same
  bytes as mjml 5.4.1 + sanitize-html, and nothing ported here needs it.

## What moved to Rust

- `notifications.preview` and `notifications.previewBranding` (`src/procs/email_preview.rs`).
  - The email bodies are prepared by `apps/api-rs/tools/render_preview_emails.ts` from the real
    TS templates, with placeholders, into `src/procs/emails/preview_*.json`.
  - The script checks every message against a real render for 5 store looks and 5 store names
    before writing. 57 of 60 messages are ready; the 3 team reports hand back.
  - Run it again after any change to the email templates, the samples or the email shell:
    `bun --no-env-file apps/api-rs/tools/render_preview_emails.ts`
    (`EMAIL_TS_ROOT=<checkout with node_modules>` if this checkout has none).
- `staff.resendInvitation` (`src/procs/email_invites.rs`): same steps as Better Auth's resend.
  The email goes last, after all rows are written.

## Hands back to TS

- Previews: team reports, a saved design, a live imported (Liquid) theme, a logo only in the
  checkout branding, theme values Rust cannot read the same way.
- Resend: no platform sender, no recorded role on the invitation, app sessions.

## Still TS (not started here)

- `notifications.previewDesign` (drawn from design blocks).
- Sends that TS does during the request and whose answer is the send result:
  `notifications.sendTest`, `marketing.campaigns.testSend`, `orders.sendRecovery`,
  `giftCards.resend`, `customers.sendEmail`. No outbox event exists for them.
- `orders.previewMessage`, `orders.previewRecovery`: real order data; needs a full port of the
  React templates and `buildTemplateData`.
- GST invoice, purchase order and contract emails are React templates, not MJML.

## Sweep

- `PW_ONLY=email1`: 40/40 match, answers 32/32, DB diff 40/40.
- For Rust to answer the two `staff.resendInvitation` cases, run with `AUTH_MAIL_FAKE=<file>`,
  `PLATFORM_EMAIL_NAME=<brand>`, `ADMIN_URL=<origin>` and `AUTH_TRUSTED_ORIGINS=<origin>` (and
  `NODE_ENV=development`). Without them Rust has no platform sender or auth config and hands back.
