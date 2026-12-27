# 2026-12-26 — api-rs: sender email + umami.report (unswept)

Branch `rust-move`. Compiles (`cargo check --tests`); the parity sweep has not run yet. The new paths
are not in `tools/ported.ts` or `api-rs-paths` until they pass the sweep.

## Ported

- `notifications.senderEmail`, `notifications.setSenderEmail`, `notifications.checkSenderEmail`,
  `notifications.removeSenderEmail` — `apps/api-rs/src/procs/sender_email.rs`.
  - Platform account read from env like `platformEmailFromEnv`: `SENDER_EMAIL_PROVIDER=dev` (default)
    uses an offline provider kept in this process's memory (TS keeps its own, the same way);
    `ses`/`resend` with the SES_* keys uses SESv2 domain identities (Create/Get/PutMailFrom/Delete,
    SigV4, endpoint `AWS_ENDPOINT_URL_SESV2`); no SES keys means the provider that refuses.
  - Rate limits copy `limitOrThrow` (`sender-email-set` 5/hour, `sender-email-check` 12/10 min)
    through `ses_check::limit_or_throw`. `SenderEmailError` answers BAD_REQUEST with `data.reason`.
  - Hands back: an env TS would refuse, an SES answer the SDK would retry (5xx, 429, throttling,
    no answer), a provider throw TS lets escape as a 500 (outside `createIdentity`), SES fields of
    an odd type, display names with spaces JS and Rust class differently (U+FEFF, U+0085, U+180E).
  - `removeSenderEmail` is sensitive: step-up is handled centrally (`step_up.rs`), nothing here.
- `umami.report` — `apps/api-rs/src/procs/umami_report.rs`. The eight Umami calls go out at once
  (`tokio::join!`, like `Promise.all`); breakdowns try the next type name on a 400. When calls fail
  with different codes the TS answer depends on which lands first, so that case hands back.
  `umami.rs` helpers became `pub(super)` (no behaviour change).

## Sweep sections (parity_writes.ts)

- `outside-send`: sender email on the offline provider (bad / reserved / another store's domain,
  pending → verified, same-domain rename, failed → restarted, remove, both rate limits) and
  `umami.report` (not installed, not connected, ready on Umami 3 and 2 figures, today / custom,
  key refused, unknown website, unreadable key, private address). Report requests are compared
  sorted, because both sides send them in parallel.
- `outside-send-ses` (run alone): the same sender cases on the SES fake (sets SENDER_EMAIL_PROVIDER=ses
  and made-up SES keys before api-rs starts), plus verified-at-once, MAIL FROM refused and retried,
  create refused, an identity someone else holds, and an identity gone from SES.
- `fake_outside.ts`: Umami `/stats`, `/pageviews`, `/metrics`; SES sender identities kept per side.

## To check in the sweep

- The CreateEmailIdentity / mail-from JSON body is written by hand in the SDK's member order
  (`EmailIdentity`, `Tags`, `ConfigurationSetName`); the request comparison will show any drift.
- The rate-limit retry minutes depend on the prefilled Redis entries' age (set 9.5 minutes back).
