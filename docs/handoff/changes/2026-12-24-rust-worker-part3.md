# Rust worker, part 3 (branch rust-move, 24-25 Dec)

More worker jobs ported into `apps/worker-rs`, each checked against TS on the local DB with
`apps/worker-rs/tools/parity/run.py`. Nothing runs in Rust on the live shop: a job moves only when
its name is in `RUST_WORKER_JOBS` on both workers, and deploy does not set it.

## Ported
- **cart-suggestions** sweep (AI picks per product, the mock/off/unlimited AI modes). The cart buy
  rule with pre-order campaigns moved into a shared crate `crates/commerce-rules`, used by
  storefront-rs and worker-rs. Text rules (`cart_suggestions/text.rs`) pass the TS test vectors.
- **back-in-stock** restock job body (`jobs/back_in_stock.rs`, `worker-rs restock <store> <variant>`):
  settings check, free quota, batches with the pause, stop when stock runs out, custom domain links.
- **outbox relay** (`jobs/outbox_relay/`, `worker-rs once outbox-relay`): every outbox event routed
  to the same queues with the same job ids and options; `routes.json` is generated from the TS
  constants (`tools/outbox/consts.ts`) and checked by the `outbox-routes` case.
- **rollouts-tick**: start, end and fail rollouts (theme publish + versions, checkout branding,
  discount and catalog changes).
- **Order messages** with their own data: return / exchange / claim messages, refund issued,
  shipping update (with the old waybill), COD confirm link (WhatsApp first, else email), balance
  asks (deposit and edit balances, pay-by date), draft invoices (reminder flag), transfer
  requested, and the merchant's unpaid-cancel notice. Every order template is now ported,
  including the apps' extras (Affiliates invite, GST invoices links and attached PDFs), which
  come from the TS render step's `emailExtras` and go out as SES attachments.
- **More sweeps (25 Dec)**: fx-rates (ECB file, own queue, `once fx-rates`),
  sender-email-verify (SES identities), shopify-token-sweep (token exchange, re-sealed
  credential), import-snapshot-cleanup (the importer's job runs in the TS plugin host through
  the new render-step op `appJob`).
- **Member and inbox messages (25 Dec night)**: member-daily-summary, member-reports
  (`jobs/member_reports.rs`, shared member choices / permissions / sends in `member_alerts.rs`),
  inbox-chat-emails, whatsapp-app-sync (fake Graph). The report's words come from the new
  render-step op `composeReport`; the figures' SQL is drizzle's own, printed by
  `apps/worker-rs/tools/sql-log.ts`. The sweeps take `WRS_NOW` (parity only) as TS takes `now`.
  Handed back: shipping-tracker (courier adapters + order status recompute), automations-tick
  (plan metering), seo-weekly-email (SEO audit).
- **Harness safety**: bun now runs with `--no-env-file` everywhere in parity (`RENDER_ARGS` for
  the render step). Before this, bun loaded the repo's .env and one TS run tried to read a GST
  PDF from the real R2 bucket (refused, 401; nothing written).
- **Per-store fairness** in the Rust BullMQ worker (`src/bull/fair.rs`): the same
  `fair:<queue>:<storeId>` leases as `fairProcessor`, put-back without using an attempt, lease
  renewal, `QUEUE_LIMITS` copied as `queue_limits.json` with a drift check. Tested with
  `tools/fair-harness.ts` (TS vs Rust identical; a TS and a Rust worker sharing a queue keep the
  cap). No queue consumer is switched over.

## Parity
Full run on 25 Dec night: 109 cases, all same (the 102 below plus member-daily-summary before
and after noon, member-reports weekly and monthly, inbox-chat-emails, whatsapp-app-sync with and
without the app secret).

Full run on 25 Dec evening: 102 cases, all same, none different (everything below plus 4 app-extras
order messages, 5 fx-rates cases, sender-email-verify, shopify-token-sweep,
import-snapshot-cleanup).

Notify cases: 39, all same (13 more after the full run below: balance, draft invoice, transfer,
unpaid-cancel notice). `queue-limits` case: same. Full run on 25 Dec: 76 cases, all same (sweeps, 14 deliveries, 26 order messages, 5 restocks, the
cart-suggestions cases, outbox relay + routes, rollouts-tick). The `indexnow` case once showed a
difference from a cursor left in Redis by an earlier case; its setup now clears every fixture
store's IndexNow keys, and it is same again.

## TS bugs found
#1919: the afternoon daily summary's subject says "yesterday" while it covers today so far.
#1910: the back-in-stock brand loader uses the transaction after it has committed, so restock
emails hang. Not fixed in TS; the harness compares against the intended behaviour.

## Still TS / left
- The queue-level move, so the notifications and back-in-stock consumers can run in Rust (about
  a day; fairness is ready).
- Outbox relay for the platform sales store (billing side effects; half a day to a day).
- automations-tick, loyalty-points, class C polls: see plan.md.
