# api-rs: change email, delete account, MCP consent page (unswept)

- New: `apps/api-rs/src/ba/account_more.rs` (`account.requestEmailChange`, `confirmEmailChange`,
  `sendDeletionCode`, `deleteAccount`), `apps/api-rs/src/ba/oauth_consent.rs`
  (`oauthConsent.request`, `oauthConsent.decide`), emails `src/ba/emails/email_change_code.json`,
  `email_changed.json`, `account_deletion_code.json` (from `tools/render_auth_emails.ts`).
- Changed: `ba/mail.rs` (`send_account_email`), `ba/mod.rs`, `ba/people.rs` (`member_stores` is
  `pub(super)`; store ids bound as `$1::text::uuid`, since a `String` bound to `$1::uuid` is refused
  by tokio-postgres once Postgres types the parameter uuid), `main.rs` (routing, before `people_auth`).
- Matches TS: the member's Redis limits on TS's keys, Better Auth 1.7.14 email-otp code rows
  (`<code>:<tries>`, atomic consume for change email, 3 tries), the same platform emails, auth code
  `kmz_…` stored as SHA-256, return address built like JS `URLSearchParams.set` (unit tests).
- Differs on purpose: Rust never prints a deletion code to its log when the email fails (TS does
  outside production); no localhost `ADMIN_URL` default on a production server (hands back).
- Hands back: Zod-refused input, non-ASCII email/slug, mobile token on the change-email steps, no
  Redis, no platform sender where a code must go out, no `SETTINGS_SECRET` / a stored photo for the
  delete, access tokens, an address the `url` crate cannot parse.
- Not ported: `account.setAvatar` (image resize), `inbox.suggestReplies` / `summarise` /
  `training.scenario` (need `inboxAssistContext` and `inboxAiPack`: store search, zones, cart).
- TS bug filed: #1950 (deletion code shares Better Auth's public `email-verification` namespace).
- Sweep (not run): `PW_ONLY=leftovers1` in `tools/parity_writes.ts`; the change email / delete
  account flows in `tools/auth_parity.ts` (need `AUTH_REDIS_URL` and `SETTINGS_SECRET`).

## Round 2 (unswept)

- Ported: `onboarding.start`, `onboarding.slugAvailability`, `onboarding.joinWaitlist`
  (`apps/api-rs/src/ba/onboarding.rs`); `ai.status`, `ai.settings`, `ai.saveSettings`,
  `apps.orderStates` (`apps/api-rs/src/procs/leftovers2.rs`). `ai_client.rs`: `ai_settings`,
  `plan_quota`, `unlimited` made `pub(super)` (no change in behaviour).
- Sweep (not run): `PW_ONLY=leftovers2`. No extra env: AI answers follow the run's env (no AI key
  means configured false); the waitlist uses `REDIS_URL` (cleared at the start of the section).
- Left on TS and why: see the plan's "Leftovers round 2" section.

## Round 3 (unswept)

- Ported: `apps.list`, `apps.connectForm`, `apps.testConnection` (couriers), `apps.install`,
  `shipping.freeAbove` (`apps/api-rs/src/procs/leftovers3.rs`). New data file
  `src/procs/app_connect_forms.json` from `tools/app_connect_forms.ts`.
- Shared-file changes (no behaviour change): `kit_writes_store2.rs` courier test split into
  `courier_test` (limit name and registry as parameters), `rate_limit` made `pub(super)`;
  `shell.rs` `list_store_apps`, `AppsOut.list`, `apps_settings` made `pub(super)`, new
  `access_for_app`.
- TS bug filed: #1953 (`shipping.freeAbove`, `apps.connectForm` logged as changes).
- Sweep (not run): `PW_ONLY=leftovers3`. Courier cases stop at the PIN code check (no outside call).
- Still on TS, with what each needs: the plan's "Leftovers round 3" section.

## Round 4 (unswept)

- Ported (`apps/api-rs/src/procs/leftovers4.rs`): `storeNotificationChannels` as `store_channels`;
  `customerAccounts.get`, `customerAccounts.save`, `checkoutSettings.phoneCode`, `marketing.setup`,
  `marketing.campaigns.whatsappTemplates` (no-channel answer), `platformApps.whatsapp`,
  `platformApps.whatsappMessages`, `platformApps.disconnectWhatsapp` (step-up through the shared list).
- Hands back before any write or outside call wherever Meta would be asked (WhatsApp template status
  and template list): TS's WhatsApp package hard-codes graph.facebook.com.
- Shared files: `procs/mod.rs` (module + routing), `tools/parity_writes.ts` (new `leftovers4`
  section; `leftovers2`'s order query no longer uses a missing `created_at`).
- Not done this round: `apps.uninstall` / `uninstallMany` / `disconnect`, the Meta-calling
  `platformApps.*` and `inbox.whatsappTemplates`, store search and later items (see the plan).
- Sweep (not run): `PW_ONLY=leftovers4`. No fakes needed.

## Round 5 (unswept)

- Ported (`apps/api-rs/src/procs/leftovers5.rs`): `apps.uninstall`, `apps.uninstallMany`,
  `apps.disconnect` (settings records rewritten without the app's providers, install history,
  Cart drawer unpublished, Quantity breaks paused, workflows on the app's pieces paused, Automations
  blocked by Growth workflows); `billing.autopay`, `billing.apps`, `billing.startAutopay` (AutoPay
  off), `billing.cancelAutopay` (no Razorpay call needed), `billing.usageBillCsv` refusals.
- Hands back: anything that bills or asks Razorpay (`buyApp`, `buyCredits`, `choose`, real
  AutoPay start/cancel), `billing.view`, `billing.quote`, the CSV itself, app bill links on a sales
  store, no `store_plan` row.
- Shared files: `procs/mod.rs` (module + routing), `procs/shell.rs` (new read-only
  `store_app_access`), `procs/kit_writes_store.rs` (`parse_storage` now `pub(super)`),
  `tools/parity_writes.ts` (new `leftovers5` section; restores apps/settings, install history,
  workflows, deals, drawer and `store_plan`).
- TS bugs filed: #1956, #1957.
- Sweep (not run): `PW_ONLY=leftovers5`. No fakes needed; `billing.startAutopay` expects a
  hand-back when the run's env has `PLATFORM_RAZORPAY_KEY_ID`.
