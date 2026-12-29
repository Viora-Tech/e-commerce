# api-rs: store emails sent from Rust (29 Dec 2026)

Branch `rs-send`. Follows `2026-12-29-api-rs-email-renderer.md` (the byte-equal renderer in
`apps/api-rs/src/mail/`). The procedures that rendered and sent an email inside the request
used to hand back to TS. They now run in Rust.

## What moved

| Procedure | TS source | Rust |
| --- | --- | --- |
| `notifications.sendTest` | `sendTestMessage` | `procs/mail_sends.rs` |
| `orders.previewMessage` | `previewOrderMessage` | `procs/mail_sends.rs` |
| `orders.previewRecovery` | `previewRecovery` / `previewCartRecovery` | `procs/mail_sends.rs` |
| `orders.sendRecovery` | `sendRecovery` / `deliverCartRecovery` | `procs/mail_sends.rs` |
| `customers.sendEmail` | `emailCustomer` / `deliverEmailTo` | `procs/mail_sends.rs` |
| `giftCards.resend` | `deliverGiftCard` | `procs/mail_sends.rs` |
| `marketing.campaigns.testSend` (block campaigns) | `testSendCampaignEmail` / `renderMarketingEmail` | `procs/mail_sends.rs`, `mail/marketing.rs` |
| `yearRecap.sendTest` | `sendRecapTest` / `recapTemplateData` | `procs/recap.rs` |

The routes left `message_previews.rs` and `leftovers6.rs`. Those files now hold only what is
still theirs.

## New parts

- `mail/channels.rs` has the transports. It is copied from worker-rs `deliver.rs` and `ses.rs`:
  - SES v2 `SendEmail` with SigV4 and the SDK's 3 attempts.
  - Resend `POST /emails`.
  - `withFallback`, WhatsApp Graph `messages`.
  - `platformEmailFromEnv`, `chooseSender` and the suppression refusal.
  - Every address comes from an `Endpoints` value: `AWS_ENDPOINT_URL_SESV2`, `RESEND_API_URL`,
    `META_GRAPH_BASE_URL`. The last two follow the `testBaseUrl` rule: with
    `NODE_ENV=production`, only a loopback address is used.
  - Tests send only to local axum fakes on 127.0.0.1.
- `mail/whatsapp.rs` has `templateParams`, `param` and `buildPayload`, only for the templates
  api-rs sends or previews.
- `mail/marketing.rs` has `renderMarketingEmail` and `applyMergeTags`, without the cart,
  tracking, pixel or unsubscribe parts, which only real sends have.
- `procs/mail_data.rs` has `buildTemplateData` and `buildCartTemplateData`, plus the signed
  links (thank-you, balance, invoice, recovery). They are copied from worker-rs `order_notify.rs`.
  `returnsUrl` reads `parseReturnPolicy` through `zod/return_policy.json`.
- `procs/mail_sends.rs::store_channels` is `storeNotificationChannels`:
  - only the installed apps' factories;
  - every provider decrypted, and one blob that does not open hands back;
  - the factory checks run through `kit_batch15::provider_errors`;
  - the store's own SES is tagged `store-id`;
  - the platform sender is added when the store has no email app;
  - the suppression list is read up front.
  - Brand (`store_brand_json`) and the saved design (`email_template_design`) are added to each
    transactional email, the same way the TS wrappers add them.
- `zod/in_campaigns_test_send.json` was built by hand from the `blocks` program of
  `in_campaigns_create.json`, with `to` as `z.email().max(254)`.
- Two small visibility changes: `kit_writes_money2::spendable_store_credit` and
  `email_preview::email_footer_address` are now `pub(super)`.

## Same side effects as TS

- `notification` rows:
  - `customers.sendEmail` and `giftCards.resend` add one row per email channel;
  - `orders.sendRecovery` adds or updates one row per (cart, channel, template).
- `cart.recovery_sent_at` and `gift_card.delivered_at` are set when a send worked.
- `customer_note` gets "Emailed: …".
- `notifications-send-test` allows 5 per store every 10 minutes (Redis). The hit is counted
  only after every case that could hand back.
- `record_change` runs for the writes. It does not run for the previews or for `testSend`,
  which counts as a test name.
- Refusals use TS's codes and messages:
  - `PRECONDITION_FAILED` for "Enable an email or WhatsApp channel…", "not agreed to marketing…"
    and "Set up an email channel…";
  - `BAD_GATEWAY` for "The email was not sent: …";
  - `BAD_REQUEST` for "no email channel is enabled" and for the gift card reasons.

## Still on TS (hands back before any send)

- The development log channels: `log`, `log-sms`, and the log fallback with no platform account.
- A platform email env that TS would refuse.
- A stored secret that no key opens.
- A provider config that the factory checks disagree on.
- An SES region that is not a plain host label.
- A WhatsApp token that is not a plain header value.
- The team report templates. Their layout needs the dark logo and button text colour.
- Cases where `store_brand_json` hands back, such as an imported theme.
- WhatsApp previews in template mode, because `whatsappTemplateSpec` is not ported. Test mode
  and stores without WhatsApp are answered.
- A WhatsApp template not listed in `mail/whatsapp.rs`.
- A draft invoice preview with a store credit payment row, because `draftStoreCreditDue` is not
  ported.
- A campaign `testSend` with a visual design (MJML).
- A UPI or bank transfer abroad with an amount.
- A gift card code that is not ASCII.
- A year recap in a zone other than IST or UTC.

## Checks

- `cargo check --tests` passes. No new warnings.
- `cargo test -- mail recap leftovers6 message_previews`: 49 passed. This includes:
  - the SES-to-Resend fallback against local fakes, with 3 SES attempts and no fallback on a
    refused message;
  - the WhatsApp Graph post and error against a local fake;
  - the SES body key order, mailboxes and `chooseSender`;
  - WhatsApp params and payloads;
  - the marketing block HTML and text, and the testSend Zod program;
  - phone lookup variants, gift card code format, money, dates and pre-order settings.
- Not run: the procedures against a database. api-rs has no DB test harness for them. Try
  them on dev:
  - "Send test" in Settings → Notifications;
  - the order "Review email" dialog;
  - "Send recovery" on an abandoned checkout;
  - "Email customer";
  - "Resend" on a gift card;
  - a campaign test send;
  - the Year recap "Send me a test".
