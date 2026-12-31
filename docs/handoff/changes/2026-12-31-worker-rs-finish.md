# Rust worker: loyalty points ported, full gap list (31 Dec)

Branch `worker-rs-finish` (from `origin/dev`). Nothing switched on: a job only moves to Rust when its
name is added to `RUST_WORKER_JOBS` on both workers.

## What changed

- **Loyalty points now in Rust** (`apps/worker-rs/src/jobs/loyalty/`). The hourly `loyalty-points`
  sweep is a full copy of the TS one (`apps/worker/src/loyalty.ts` and `packages/core/src/loyalty`):
  - review and birthday points,
  - waiting points credited when their time comes (order points worked out again from the order,
    store credit or plain points, tiers moved with their tag, free reward and email),
  - the daily steps: earn rules made from the old settings, membership anniversaries, referrals
    (points or a code), points that ran out, codes of cancelled orders opened again, expired codes,
    the "points / reward running out" emails queued, tiers checked once a store day,
  - the "points expiring" emails sent (the render step builds them, Rust sends them).
- Proved the same as TS with the parity harness (case `loyalty-points`, frozen clock, 4 stores):
  every row of 12 tables and both emails were the same. One TS detail copied on purpose: times
  read back from the database are cut to whole milliseconds, as JS does.
- The parity harness can now use its own database names (`WRS_TEMPLATE`, `WRS_DB_SUFFIX`) so two
  sessions can run it at once.
- `apps/worker-rs/docs/jobs.md` row 20 updated.

To turn it on: add `loyalty-points` to `RUST_WORKER_JOBS` on both workers (TS then sends the sweep
to `{system}-sweeps-rs`). The worker-rs image needs the render step (bun) for the email.

## Gap list: every job the TS worker runs

"Proven" = parity run the same as TS. "Off" = ported but not switched on yet.

### Scheduled sweeps (41)

| Job | Rust | Why it stays TS |
|---|---|---|
| shipping-tracker, store-credit-expiry, emails-stopped, payment-fees, courier-charges, refund-sync, sender-email-verify, marketing-tick, automations-tick, import-snapshot-cleanup, review-requests, cart-suggestions, affiliate-commissions, member-daily-summary, inbox-chat-emails, member-reports, home-cards, search-console-sweep, social-due-posts, social-routines, seo-weekly-email, indexnow, automations-prune, pixels-prune, api-activity-prune, store-activity-prune, shopify-token-sweep, whatsapp-app-sync, retention-prune, rollouts-tick, fx-rates, media-video-backfill, bug-report-sync | proven, off | - |
| order-push, unpaid-order-expiry, preorder-balance, billing-sweep | proven, off (money steps run in TS through the render step) | courier booking, gateway checks, cancels and billing are shared money code |
| **loyalty-points** | **proven, off (new today)** | - |
| review-summaries | missing | AI job: stays TS by design |
| domain-verify, domain-certificate | missing | domains and certificates (Cloudflare, Dokploy): kept in TS |

### Queue workers

| Job | Rust | Why it stays TS |
|---|---|---|
| heartbeat, notifications, marketing-send, automations-trigger, automations-step, pixels-order, back-in-stock, inbox-whatsapp-send, mobile-push | proven, off | - |
| pixels-send, channel-sync, push | proven queue, off (the send itself runs in TS through the render step) | Meta / Google / ChatGPT catalog code; Web Push encryption needs a crate we do not have |
| outbox-relay | proven as a one-off run; the queue consumer is not switched | the platform sales store's billing side effects stay in TS; switching needs a split queue |
| theme-convert | Rust only (no TS twin) | - |
| store-export | missing | needs a zip crate: **waiting on the owner** |
| media-process, media-video, theme-screenshot | missing | sharp, ffmpeg, Chromium: stay TS by design |
| ai-bulk-write, inbox-ai-reply, purchase-documents | missing | AI jobs: stay TS by design |
| app-events, app-jobs | missing | run plugin code (plugin host): kept in TS |
| domain-route | missing | domains: kept in TS |

Also inside the TS worker, not queues: the webhook server, edge purge, storefront warm-up, memory
guard, old-job trimming. All stay TS.

## Not checked

- Loyalty: one waiting entry failing on its own (logged and skipped) is not in the parity case.
- The loyalty sweep was not run against a copy of real shop data, only the parity fixtures.
- No other jobs were ported today: everything still missing stays TS by design or waits on the
  owner (zip crate).
