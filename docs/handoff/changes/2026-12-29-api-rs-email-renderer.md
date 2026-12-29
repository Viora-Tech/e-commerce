# api-rs: store email renderer in Rust (29 Dec 2026)

Branch `rs-mail` (from `origin/dev`). Not pushed, not merged.

## What it is

`apps/api-rs/src/mail/` draws the store emails (packages/notifications, React Email on React 19,
`@react-email/render` 2.1.0) with the same bytes as TS `renderEmail(template, data)`: subject,
plain text, HTML, and `renderWhatsapp` text.

- `html.rs`: element tree, React's HTML writer (escaping, `<!-- -->` between text nodes, void
  tags, style strings), the `@react-email/components` parts (Section, Row, Column, Container, Text,
  Link, Img, Button with its Outlook comments, Preview padding, Body rules), the document shell.
- `view.rs`: the look (layout, header, help box, footer, social icons, items panel, every block).
- `copy.rs`: every word (`templateContent`, footer reasons). `compose.rs`: every composer.
- `design.rs`: saved designs (Edit design): `parseEmailDesign`, `resolveDesign`, variables,
  `DesignedEmail` and the free blocks; `default_design` = `defaultEmailDesign`.
- `report.rs`: the team performance report (`PerformanceReportEmail`).
- `samples.rs` + `samples.json`: `sampleTemplateDataByTemplate` and `sampleTemplateDataFor`'s dates.
- `TemplateData` comes in as JSON (`serde_json::Value`); `js.rs` reads it the way JS does.

`render_email` answers `None` only for the weekly/monthly report without `report` data (the old
layout; core always sets `report`, so it is not reached). Callers hand back on `None`.

## Proof

`apps/api-rs/tools/gen_mail_cases.ts` renders every template with the real TS code over: the
sample, a full store look with a hand-typed subject and note, awkward text (quotes, `&`, `<`,
emoji, long words) with a light colour and no shop address, missing parts (no items, links,
route, parcels, brand), a saved design with every free block (designable templates), and two
report variants (report templates). Output: `src/mail/cases/*.json` (328 cases, ~5 MB) and
`_samples.json` (dated samples and default designs for a fixed day).

    EMAIL_TS_ROOT=E:/Viora-Tech/e-commerce/wt-spa bun --no-env-file apps/api-rs/tools/gen_mail_cases.ts

`cargo test mail::` → 328 of 328 cases equal byte for byte, 66 of 66 templates; dated samples and
default designs equal. Re-run the generator after any change in packages/notifications.

## MJML

Not ported. `mrml` 5 was tried in a scratch crate (not added to the repo) against the 20 campaign
starters compiled by mjml 5.4.1: 0 of 20 equal (mjml 5 output is formatted differently and ~30%
longer). Arbitrary merchant MJML has no fixed shape to pre-compile, so `marketing.campaigns.testSend`
with a visual design and `marketing.emailTemplates.starters` stay on TS. No crate was added.

## Actions (`procs/mail_actions.rs`)

Ported:
- `devEmails.render`: the sample message with `STOREFRONT_URL`'s origin as shop URL, rendered in Rust.
  Moved here from `message_previews.rs` (its route, function and test removed there).
- `notifications.previewDesign`: sample for the store's name (dated today), `storeEmailBrand`, the
  draft design (or the default one), rendered in Rust; the design-preview rate limit counts after
  everything that could hand back. New `email_preview::store_brand_json`; `store_name` and
  `design_preview_limit` made `pub(crate)`.

Still hand back (and why):
- Real sends: `notifications.sendTest`, `orders.sendRecovery`, `customers.sendEmail`,
  `giftCards.resend`, `yearRecap.sendTest`, a block campaign's `marketing.campaigns.testSend`. TS
  sends inside the request through `storeNotificationChannels` (store apps decrypted from
  settings, own SES with store tag, WhatsApp, platform SES/Resend with `chooseSender`, suppression
  guard, brand and saved-design wrappers), not through a queue. api-rs has none of that.
  `apps/worker-rs/src/deliver.rs` + `ses.rs` already port that path for the worker (with a TS
  render step); the next step is to share it with api-rs and swap its render step for `crate::mail`.
- `orders.previewMessage`, `orders.previewRecovery`: need `buildTemplateData` /
  `buildCartTemplateData` (order and cart → `TemplateData`, with route ETA and parcels) in Rust.
- `marketing.emailTemplates.starters`, `testSend` with a design: MJML (above).
