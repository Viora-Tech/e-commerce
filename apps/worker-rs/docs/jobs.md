# Worker jobs: inventory and Rust port status

Source: `apps/worker/src/index.ts` and the files it calls, read 24 Dec 2026. Core functions live
in `packages/core/src/...` unless a path says otherwise. "unsure" means not followed all the way down.

Status values:
- **Rust ✅**: ported, and the parity harness shows the same DB rows, result, jobs and outgoing requests as TS.
- **TS**: not ported yet.
- **TS (keep)**: should stay on TS for now (the reason is in the row).
- **Rust ✅, money in TS**: Rust runs the sweep (listers, plain DB steps, counts) and hands the money-moving steps to the TS render step (`render/money.ts`, `money:*` ops) so they run the exact TS code; parity as for Rust ✅. The row says what is not native yet.

None of the ported jobs runs in Rust on the live shop. A job moves only when its name is in
`RUST_WORKER_JOBS` on both workers (see [plan.md](plan.md)), and nothing in deploy sets it.

## Classes

- **A**: only DB work, or DB work plus adding jobs to a queue. Port first.
- **B**: sends messages (email/WhatsApp/push). Needs the React Email output; see "Message rendering" below.
- **C**: calls a courier, payment gateway or other outside API (faked in tests).
- **D**: heavy CPU or memory work (sharp, ffmpeg, Chromium, AI calls, whole-store export).
- **E**: domains and infrastructure (DNS, Cloudflare, Dokploy, TLS).

## Ranked by weight and risk

Heaviest on memory/CPU (the reason for the Rust move), most to least:
1. `media-process` (sharp: AVIF/WebP), `media-video` (ffmpeg), `theme-screenshot` (Chromium) are class D.
   Their memory sits in native libraries and child processes, not in the JS heap, so Rust saves little there.
   Moving them out of the main worker container would help more than rewriting them.
2. `store-export` (reads the whole store), the AI jobs (`ai-bulk-write`, `review-summaries`, `inbox-ai-reply`,
   `purchase-documents`), `notifications` / `marketing-send` (React Email rendering), `home-cards` (heavy reads).
3. Everything else is light: one lister query plus small per-store queries.

Riskiest (money, order state, customer messages):
`unpaid-order-expiry`, `preorder-balance`, `refund-sync`, `billing-sweep`, `store-credit-expiry`,
`affiliate-commissions`, `rollouts-tick`, `outbox-relay`, `notifications`, `marketing-send`,
`order-push`, `shipping-tracker`.

## Table 1: scheduled sweeps (queue `{system}-sweeps`, payload `{}`)

| # | name | schedule | weight | risk | class | status |
|---|---|---|---|---|---|---|
| 1 | shipping-tracker | 1 h | med | high (order status) | C | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported 25 Dec (`src/jobs/shipping_tracker/`): `applyTracking` (status, delivered/lost scans and the claim estimate, RTO tasks with their serial units, NDR raise/resolve, outbox events), `recomputeOrderStatuses` (imported orders too) the full shipping-settings check (a store whose saved settings fail the schema has no couriers, as in TS) and tracking for every courier the TS tracker asks: Delhivery, RapidShyp, Shiprocket, Shipway, Xpressbees, Blue Dart, DTDC, Ekart, Shadowfax, DHL Express, FedEx, ShipGlobal and the demo courier (India Post tracks by hand). Same as TS against fake couriers (85 parcels, 17 stores): delivered, out for delivery, RTO (a shared box, serials), NDR, lost, unknown statuses, courier errors, no-record notes, token re-logins (Xpressbees, Blue Dart, DTDC), a Shadowfax reverse pickup, a null scan location, the demo courier on a frozen clock, a courier that cannot be built, a malformed policy. Replacements paid with store credit (27 Dec): `refreshCarriedOver` with `carriedOver` and the old order's `keptPaise` facts (store credit at checkout and by manual collection, refunds back, store credit refunds of the old order, a cancelled old order, an imported refund, the replacement of a tracked old order), checked by 4 replacement links in the case. |
| 2 | order-push | 5 min | med | high (books courier orders) | C | **Rust ✅, money in TS** (27 Dec parity: same as TS). `src/jobs/order_push.rs`: Rust walks the stores (`stores_with_order_push_couriers`, then `stores_with_saved_orders_to_cancel`) and adds the counts; each store's `cancelPushedOrders` + `pushPendingOrders` and `cancelSavedOrders` run in the render step (`money:orderPush`, `money:savedOrders`, render/money.ts) inside one store transaction as in TS. Missing natively: courier booking and cancelling (all couriers' order APIs). Parity case has one Shiprocket store with nothing to push (both sides run the same TS code). |
| 3 | unpaid-order-expiry | 1 min | med | high (money, cancels) | C | **Rust ✅, money in TS** (27 Dec parity: same as TS). `src/jobs/unpaid_expiry.rs`, same step order as TS. Native: the store listers, the `payment_pending` nudge (`queuePaymentPendingNudges`, with `messageOn`), `releaseExpiredDraftHolds`, `releaseExpiredExchangeHolds` (`releaseReserved`, bundles too), `expireCheckoutDrafts` (hold, discount uses, open attempts, note). TS steps (render/money.ts): `recoverPaidCheckoutDrafts` (`money:draftRecover`), `expireUnpaidOrders` (`money:unpaidExpire`: gateway check + `cancelOrder`), `runManualFollowUp`, `runCodConfirmationSweep`, `runPayOnlineReminders`. Missing natively: those five (gateway status checks, `cancelOrder`, `applyPaymentStatus`, their messages). Parity: a nudge, an expired unpaid order cancelled, a draft hold, two quiet checkout drafts, an exchange hold. |
| 4 | preorder-balance | 1 min | low | high | C | **Rust ✅, money in TS** (27 Dec parity: same as TS). `src/jobs/preorder_balance.rs`: candidates, `parsePreorderStoreSettings`, `nextBalanceStep` and the reminder (`sendBalanceReminder`, outbox `order.balance_reminder`) are Rust; `requestBalance` (`money:balanceRequest`) and `expireUnpaidBalance` (`money:balanceExpire`, cancel + deposit refund) run in TS. Missing natively: those two. One difference: TS resolves the store's gateways once per store before the schedule (a failure there skips the store); Rust resolves them inside each expire step (a failure skips that order only). Parity: a request, a reminder, a reminder not yet due, a `cancel_keep` cancel. |
| 5 | store-credit-expiry | 1 h | low | high (customer ledger) | A | **Rust ✅** |
| 6 | emails-stopped | 1 h | low | med | B | **Rust ✅** (SES from Rust, no template) |
| 7 | payment-fees | 30 min | low | med | C | **Rust ✅** (27 Dec parity: same as TS). `src/jobs/payment_fees.rs` + `src/jobs/gateways.rs`: started-provider resolution (installed app + `validateConfig` on `configFor`), the Razorpay Connect token refresh (`refreshPaymentCredentials`: settings saved again with every secret re-encrypted), Razorpay / Razorpay UPI and Cashfree `fetchCharges` (payment + settlement), `merchantFee` and `recordPaymentCharges`. Parity: fee + card + shopper surplus, not captured, gateway 500, USD settled in rupees, too old / recently checked / known skipped, OAuth refresh then Bearer call, Cashfree with and without a settlement. |
| 8 | courier-charges | 1 h | low | med | C | **Rust ✅** (27 Dec parity: same as TS). `src/jobs/courier_charges.rs`: connected couriers from the saved shipping settings, `syncBilledCharges` for Shiprocket (`/shipments/{id}` -> `/orders/show/{order}`, `billedChargeOf`, `dueForBillAsk`, batches of 20) and `applyBilledCharges`. `syncActualCharges` asks nobody today (only Shiprocket has `actualCharge`, and it also has `billedCharges`); a courier with `actualCharge` alone would need porting. Parity: first bill, a re-ask with an unchanged bill, not due, no shipment id, cancelled, a bill with no charge. |
| 9 | refund-sync | 24 h | low | high | C | **Rust ✅** (27 Dec parity: same as TS). `src/jobs/refund_sync.rs`: Decentro (txn id, then reference id) and Snapmint `fetchRefundStatus`, `settleRefunds` (`syncRefundedStatus`, `recomputeOrderStatuses`, `refund.settled` outbox). Parity: refunded, failed after the reference lookup, pending, Snapmint completed and a Snapmint error, one too fresh to ask. |
| 10 | domain-verify | 2 min | low | high | E | TS (keep) |
| 11 | domain-certificate | 1 min | low | high | E | TS (keep) |
| 12 | sender-email-verify | 5 min | low | med | E | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/sender_email.rs`): same as TS against a fake SES (pending, verified + MAIL FROM set, MAIL FROM kept or refused, identity lost and made again, SES failing, name taken by someone else, not due); 16 SES v2 calls identical, SigV4 checked. The development provider (`SENDER_EMAIL_PROVIDER=dev`, the default) is ported too (27 Dec, case `sender-email-verify:dev`: verified, `fail.*` failed, other domains pending), and the env checks of `platformEmailFromEnv` (missing SES / Resend keys, no `PLATFORM_EMAIL_FROM`) fail the sweep as in TS. |
| 13 | marketing-tick | 30 s | med | high | B | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported 25 Dec (`src/jobs/marketing/`): `startDueCampaigns` with `campaignAudience` (consent, unsubscribed, one per address, every segment rule incl. the newer facts of `segmentExtras`, encrypted phones), the `{marketing}-send` batch jobs, and `enrolDue` (quiet checkouts, signed-in baskets, product views, lapsed customers; engine stores enrol nothing). `processDueRuns` in Rust too (`runs.rs`, later 25 Dec): conversion and unsubscribe stops, conditions, waits, emails with the cart and personal single-use codes, WhatsApp templates, recipient checks, suppressed addresses; the render step builds each message and reads the steps / merge facts. Parity case extended with a third store of 13 runs (tokens and codes compared by run and step): same as TS on 22 runs, their message rows, 5 requests (3 emails, 2 WhatsApp) and 1 personal code. The send queue is the `marketing-send` row below. |
| 14 | automations-tick | 30 s | low | med | A (engine) | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported 25 Dec (`src/jobs/automations/`): `runTickJob` with `automationTick` (approvals past their time, schedules and `nextFireAt` in IST, lost runs, the due list, the paused-Growth rule), `startRuns` for the tick's events (the workflow definition check, dedupe, the 50-an-hour breaker that switches a workflow off, the run and its record, `ensureStorePlan` and `meterRun` with the 80% / 100% owner alerts), Growth's four sweeps (abandoned checkout, abandoned cart, browse abandonment, lapsed customers) and the step jobs on `{automations}-step`. Same as TS (5 stores): every rule above, a plan at its limit, a schedule whose time is not text (its store's tick fails on both sides). The step and trigger queues: see Table 2. |
| 15 | import-snapshot-cleanup | 1 h | low | low | A/D | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/import_snapshots.rs`): Rust finds the stores, the importer's `cleanup-snapshots` job runs in the TS plugin host via the render step (`appJob`). Same as TS: counts, run rows, app activity and the files left in storage. |
| 16 | review-requests | 10 min | low | med | B (enqueue only) | **Rust ✅** (due + reminder marks, one outbox row per order; the email itself goes out from the TS outbox path) |
| 17 | review-summaries | 15 min | med | low | D (AI) | TS |
| 18 | cart-suggestions | 15 min | low | low | A (enqueue) | **Rust ✅** (settings, AI env switch, bulk-writer switch, running run, credit estimate with shop facts, buy rule from `crates/commerce-rules`, allowance; run + items + `{ai}-bulk-write` job. 12 stores, mock/off passes, exact credit boundary; facts of all 12 stores same) |
| 19 | affiliate-commissions | 1 h | low | high (payouts, TDS) | A | **Rust ✅** (16-commission fixture: approve, TDS, reversals, clawback, outbox) |
| 20 | loyalty-points | 1 h | low | high | B | TS (not started: needs the whole loyalty v2 engine, about 3-4k lines of TS) |
| 21 | member-daily-summary | 10 min | low | med | B | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/member_reports.rs`, `member_alerts.rs`): members' choices and permissions as TS, the daily figures and the full report (SQL copied from drizzle with `tools/sql-log.ts`), words from the render step (`composeReport`). Same as TS before and after noon: emails, WhatsApp, claims. |
| 22 | inbox-chat-emails | 2 min | low | med | B | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/inbox_chat_emails.rs`): reply, transcript and chats-waiting rules, claims, lines (store time zone, en-IN), assigned chats. Same as TS: emails, claims, notification rows. |
| 23 | member-reports | 10 min | med | low | B | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (with 21): weekly (Monday) and monthly (1st) from 9:00 IST, abandoned carts, refunds to-do. Same as TS for a week and a month. |
| 24 | home-cards | 1 h | med | low | A | **Rust ✅** (all 7 card kinds, top 6, dismissals; facts SQL copied from what drizzle sends) |
| 25 | search-console-sweep | 1 h | low | low | A (enqueue) | **Rust ✅** (only enqueues; Google is called by the TS app job) |
| 26 | social-due-posts | 1 min | low | med | A (enqueue) | **Rust ✅** (claims targets, rolls up posts, enqueues publish; Meta is called by the TS app job) |
| 27 | social-routines | 15 min | low | low | A/D | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported 25 Dec (`src/jobs/social_routines.rs`): `runDueRoutines` whole (best-time slots in the store's zone, random minutes two hours apart, `startOfLocalDay` / `zonedInstant`, products picked newest / random / from a collection, sold out and recently posted skipped, `automationAccounts` with the network blockers, the draft post with its link and targets waiting for a caption) and the `social:caption` app jobs. Same as TS on 8 routines in 3 stores; `WRS_RAND` stands in for `Math.random` in parity. Captions and publishing stay TS. |
| 28 | seo-weekly-email | 10 min | low | low | B | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported 25 Dec (`src/jobs/seo_weekly.rs`): `sendSeoWeeklyEmail` with `seoAssistantRows` (Search Console rows, the SEO item checks incl. the Google ones and duplicates, opportunity scores), the week's snapshot claim, movers against last week's snapshot or the previous period, the top three suggestions, en-IN totals, the owners' email. Same as TS (7 stores): movers up and down, split page rows, queries cut at five, duplicate titles, already sent, no rows, nothing to say, no owner. |
| 29 | indexnow | 5 min, production only | low | low | C | **Rust ✅** |
| 30 | billing-sweep | 1 h | med | high (charges merchants) | C | **Rust ✅, money in TS** (27 Dec parity: same as TS). `src/jobs/billing_sweep.rs`: the `PLATFORM_SALES_STORE_ID` check is Rust; every part (`runBillingSweep`, `runAppRenewals`, `runUsageBilling`, `runUsageReminders`, `runFairUseCheck`) runs in TS (`money:billing`), in the same order; a part that throws fails the run as in TS. Missing natively: all billing. Parity case has no subscriptions (zeros) plus the no-sales-store case. |
| 31 | automations-prune | 24 h | low | low | A | **Rust ✅** |
| 32 | pixels-prune | 24 h | low | low | A | **Rust ✅** |
| 33 | api-activity-prune | 24 h | low | low | A | **Rust ✅** |
| 34 | store-activity-prune | 24 h | low | low | A | **Rust ✅** |
| 35 | shopify-token-sweep | 24 h | low | med | C | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/shopify_tokens.rs`): same as TS against a fake Shopify (swapped, already expiring, legacy token, 401, no refresh token, sealed with another key, 500): counts, opened credentials and the 4 token-exchange requests identical. |
| 36 | whatsapp-app-sync | 10 min | low | med | C | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/whatsapp_app_sync.rs`): same as TS against a fake Graph (both syncs, refused with a code, Meta down on the last try, no token, window over, history refused); no `META_APP_SECRET` is `{ skipped: 1 }`. |
| 37 | retention-prune | cron `30 3 * * *` Asia/Kolkata | low | med (deletes carts) | A | **Rust ✅** |
| 38 | rollouts-tick | 1 min | low | high (live prices/themes) | A (complex) | **Rust ✅** (start/end/fail with theme publish + Version history snapshot, checkout branding parsed like the zod schema, discount status, catalog settings with the rupee rule; each in its own transaction. 12 rollouts over 2 stores: 3 started, 3 ended, 5 refused/failed, all tables same) |
| 39 | fx-rates | cron `30 21 * * *` Asia/Kolkata + once at boot | low | low | C | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported (`src/jobs/fx_rates.rs`, `once fx-rates`, its own queue `{fx}-rates` so not in `names()`): 5 cases same as TS against a fake ECB file (rates, day already kept, no INR, not the file, 503). The "unreachable" problem uses Bun fetch's words for a refused connection and a timeout (27 Dec, case `fx-rates:refused`: same). |
| 40 | media-video-backfill | 1 h | low | low | A (enqueue) | **Rust ✅** |
| 41 | bug-report-sync | 15 min | low | low | C | **Rust ✅** (27 Dec parity on latest dev: same as TS). Ported 25 Dec (`src/jobs/bug_reports.rs`): `pollBugReports` (status from the issue's state and labels, the closing commit, whether the fix reached main, reopened reports losing their close, the team's latest public reply with `internal:` and outside comments skipped, `scrubSecrets` and the 4,000-character cut, 404 / 500 counted as failed, 401 / 403 stop the run) and `notifyBugReportUpdate` (member check, the bug alert switches, platform email rendered without a store brand by the render step's `emailPlain`, the store's WhatsApp with a notification row). Same as TS against a fake GitHub and the fake SES / Graph: 19 reports in 2 stores, every case above; no token is `{ skipped: 1 }`. `GITHUB_API_URL` is the test seam. |

Details per sweep (function, tables, outside calls, jobs added) are in the inventory notes kept
with the port: what each ported job does is written at the top of its Rust file in `src/jobs/`.

## Table 2: queue workers (their own BullMQ queues)

| name | queue | weight | risk | class | status |
|---|---|---|---|---|---|
| heartbeat | `{system}-heartbeat` (every 60 s) | low | low | A | **Rust ✅** (`heartbeat` in `RUST_WORKER_JOBS`: TS keeps the scheduler, stops consuming) |
| outbox-relay | `{outbox}-relay` (every 5 s + nudges) | low | high (fan-out of every side effect) | A (router) | **Rust ✅** (`once outbox-relay`; routing tables from TS in `routes.json`, kept current by the `outbox-routes` case). 1 case, 86 rows over 3 stores: every routed kind, 64 jobs in 10 queues byte-same, BullMQ id error kept on the row, the 50-row batch, IndexNow paths same. Not ported: the platform sales store's billing side effects (that store is skipped; stays on TS). Queue consumer (nudges) not switched |
| notifications | `{notifications}-send` | low/med | high | B | **Rust ✅, off** (`notifications` in `RUST_WORKER_JOBS` on both workers: TS makes its Worker unstarted, Rust consumes, fair per store with `QUEUE_LIMITS.notifications`; `src/jobs/queue_workers/notifications.rs`). Order messages native (`src/order_notify.rs`, 43 order cases same as TS earlier), plus the team's new-order alert (first try, not a resend, ADMIN_URL), the app event on `{apps}-events` (same job id and retry), and the channel-failure retry rule. Handed to the TS render step: messages without an order (newsletter / back-in-stock confirm, contact form, Reviews, Affiliates: op `notificationJob`, the TS worker's own `notificationJobRunner`), gift cards on `payment_received` (op `giftCards`, only when the order has gift card lines or unsent cards), and any order message the Rust path refuses (op `notificationDeliver`). Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 9 jobs: 4 stores, member alert, resend, retry, WhatsApp only, own channels, 3 no-order templates |
| theme-convert | `{themes}-convert` (job `theme.convert`, added on theme import/save; nothing adds it yet) | high (renders every section) | med (writes theme files) | A (runs storefront-rs) | **Rust only** (new, no TS twin): `theme-convert` in `RUST_WORKER_JOBS`; runs `storefront-rs convert-theme <store> <theme> --write` (`STOREFRONT_RS_BIN`). See apps/storefront-rs/docs/theme-convert.md |
| app-events | `{apps}-events` | varies | high | C (plugin host) | TS (keep) |
| app-jobs | `{apps}-jobs` | varies | high | C/D (plugin host) | TS (keep) |
| domain-route | `{domains}-route` | low | high | E | TS (keep) |
| marketing-send | `{marketing}-send` | med | high | B | **Rust ✅, off** (25 Dec; `RUST_WORKER_JOBS=marketing-send` starts the TS Worker paused, Rust consumes it, fair per store with `QUEUE_LIMITS.marketingSend`). `src/jobs/marketing/send.rs`: `sendCampaignBatch` ×10 per job: consent re-check, no-channel failures, the message built by the render step (`marketingMessage`: merge tags, blocks or visual design, open pixel, tracked links with UTM, unsubscribe link and headers, WhatsApp template body), sent from Rust (platform / own SES, suppressed addresses skipped, WhatsApp Graph), outcome rows, campaign finished sent / failed. 1 case, 9 jobs, 70 messages, 60 requests, same as TS: every consent branch, a bounced and a bad address, a visual design, WhatsApp good and no-digit phones, no WhatsApp channel, all skipped (failed), already sent, 55 messages over two batches, a missing campaign. |
| automations-trigger | `{automations}-trigger` | low | med | B/A | **Rust ✅, off** (`automations-trigger` in `RUST_WORKER_JOBS` on both workers: TS makes its Worker unstarted, Rust consumes, fair per store with `QUEUE_LIMITS.automationsTrigger`). `src/jobs/automations/trigger.rs`: `eventForOutbox` (every built-in outbox trigger, app triggers and their `app:<plugin>:<key>` key), `startRuns` in full (order facts, COD and first-order keys, test orders and `includeTest`, imported and draft orders, loop depth, own event, dedupe, the breaker, `subscribed:<id>`, contact from the order, the plan meter) and the step jobs. Owner, gateway and contract alert rows are emailed by TS through the render step (`automationAlert`). 1 case, 15 outbox rows, same as TS: runs, records, usage, 20 queued step jobs |
| automations-step | `{automations}-step` | low | high | B/C | **Rust ✅, off** (`automations-step` the same way, `QUEUE_LIMITS.automationsStep`). `src/jobs/automations/step.rs` + `subject.rs`: the interpreter (conditions with the full rule evaluator and trace, waits, Find records, For each, the paused-Growth hold, retries, onError, the failure breaker), the subject loaders, merge tags, and the internal actions: tags on orders, customers and products, order notes, order hold and release, manual collections add / remove, and extra fields (`*.set_metafield`) of the plain types (text, number, yes/no, date, link; `src/jobs/automations/records.rs`, with the TS field checks). Handed to TS mid-run through the render step (`automationStep`, TS `advanceRun` from the node the run stands on): every other action (messages, HTTP, fulfil, cancel, app actions), extra fields of the richer types (references, rich text, money, groups ...), steps that ask for approval, stores without the Automations app, and Growth runs (their exit check runs before every node). Cancel stays in TS on purpose: it gives back stock, store credit, gift cards and coupon uses and recomputes the order's statuses (money code shared with the admin). 1 case, 24 runs, same as TS: both condition branches, tags with merge tags and money, a customer tag through the order, a wait, a due wait, a future wait, a missing subject, Find + For each over 2 customers, a hold with nothing to hold, a Growth run, a step not filled in, a gone product with onError continue, Continue only if, an unreadable version, product tags, hold / hold again / release / hold with a reason on 3 parcels, an old hold released, a draft and a missing order, 8 collection steps (added at the next position, already in, removed, not in, a missing collection, a bad id, a smart collection, no product), 9 order / customer field steps (set, same value, cleared, a wrong yes/no, a date before its minimum, a value not in the choices, an unknown field, an order with no customer), product list and decimal fields with a list over its maximum, a reference field and a cancel handed to TS mid-run |
| pixels-order | `{pixels}-order` | low | med | A/B | **Rust ✅, off** (`pixels-order`; fair per store, `QUEUE_LIMITS.pixelsOrder`; `src/jobs/queue_workers/pixels.rs`): `deliverPixelAlertRow` (owner emails, notification rows) and `runPixelOrderJob` in full (triggers incl. COD, sent once, every skip reason, implied consent by country and banner setting, no-sale reasons, IST day counts, queued log rows, `{pixels}-send` jobs). Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 21 jobs, 40 log rows, 7 send jobs, 2 emails |
| pixels-send | `{pixels}-send` | low | med | C | **Rust queue ✅, off** (`pixels-send`; fair per store, `QUEUE_LIMITS.pixelsSend`). The send itself is TS through the render step (op `pixelSend` = `runPixelSendJob`: Conversions API body, hashing, Meta's answer, log/day/status writes, about 1,500 lines). Missing in Rust: that send. Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 3 jobs (gone, paused, no token); a real Meta answer is not in the case |
| back-in-stock | `{back-in-stock}-restock` | low | high | B | **Rust ✅, off** (`back-in-stock`; fair per store, `QUEUE_LIMITS.backInStock`): the consumer runs the ported job body below. Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 3 jobs. Job body: (`worker-rs restock <store> <variant>`: settings with whole-object zod check, channels, quota per UTC month, stock check per batch, a minute between batches, usage + notified marks. 5 cases same: quota edge, suppressed address, WhatsApp only in 1-a-minute batches, sold out, both channels off, custom domain + encoded handle). TS bug found: every email alert hangs (#1910); compared against the intended behaviour |
| media-process | `{media}-process` | **high** (sharp) | med | D | TS (keep) |
| media-video | `{media}-video` | **high** (ffmpeg) | low | D | TS (keep) |
| store-export | `{store}-export` | high | med | D | TS |
| theme-screenshot | `{themes}-screenshot` | **high** (Chromium) | low | D | TS (keep) |
| ai-bulk-write | `{ai}-bulk-write` | med | med | D | TS |
| inbox-ai-reply | `{inbox}-ai-reply` | med | med | D | TS |
| inbox-whatsapp-send | `{inbox}-whatsapp-send` | low | high | B | **Rust ✅, off** (`inbox-whatsapp-send`; fair per store, `QUEUE_LIMITS.inboxWhatsapp`; `src/jobs/queue_workers/inbox_whatsapp.rs`): load and skip reasons, text and template sends to Graph, retry rule (last try saves failed), window error text, the saved row and its `inbox:<store>` event. Template validation and body come from the render step (op `inboxTemplate`). Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 14 jobs, 6 Graph calls |
| purchase-documents | `{ai}-purchase-documents` | med | low | D | TS |
| channel-sync | `{channels}-sync` (6 h / 24 h schedulers) | med | med | C | **Rust queue ✅, off** (`channel-sync`, concurrency 2; the 6 h / 24 h schedulers stay in TS): both sweeps native (same job ids). The syncs are TS through the render step (op `channelSync` = `syncChannelProvider` / `syncMetaAds`: catalog building and Meta / Google / ChatGPT / Ads APIs, about 2,000 lines). Missing in Rust: those syncs. Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 4 jobs (2 sweeps, 2 skipped syncs); real catalog uploads are not in the case |
| push | `{push}-send` | low | med | B | **Rust ✅, off** (`push`, concurrency 4; started only with the VAPID keys; `src/jobs/queue_workers/push.rs`): who gets which alert (orders, stock, approvals, sync, gateway, test push), wording, prefs, device keys, marks (ok / gone deleted). Missing in Rust: Web Push encryption (VAPID JWT + aes128gcm need P-256, no such crate in Cargo.toml): the render step builds each request (op `webPushRequest`, `web-push`'s `generateRequestDetails`) and Rust sends it; contract push wording also comes from it (op `pushMessage`). Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 9 jobs, 9 pushes (ok, gone, 500, old key) |
| mobile-push | `{push}-mobile` | low | med | B | **Rust ✅, off** (`mobile-push`, concurrency 4; `src/jobs/queue_workers/mobile_push.rs`): all native (phones, sound, minimum total, Expo batches of 100, gone tokens dropped; `EXPO_PUSH_URL` overrides the address for tests). Parity: `queue:<name>` in tools/parity (`worker-rs queue-jobs <queue>`), 27 Dec, same as TS. 4 jobs, 1 Expo call |

Also inside the worker process, not BullMQ: the Hono webhook server (payments, shipments, SES
feedback, Meta/Shopify/GitHub), `edge-purge.ts` (Postgres LISTEN → Cloudflare purge),
`storefront-warmup.ts`, `memory-guard.ts`, and `trimFinishedJobs` at boot. All stay on TS for now.

## Message rendering (class B): decision

Emails are React Email templates (`packages/notifications`, `renderEmail`), wrapped with each
store's saved design and branding (`withEmailDesigns`, `withEmailBrand`), then sent through SES
(SESv2) or a plugin channel. WhatsApp goes to the Graph API v26.0. Each send writes one
`notification` row per channel (`core/notifications/deliver.ts`).

**Decision: do not port the templates to Rust.** When a class B job moves, the Rust job does the
DB work and calls a small TS render step for the email HTML/text (a local HTTP endpoint or a
Bun child process that runs `renderEmail` with the same data), then sends the request itself.
Reasons: there are dozens of composers and shared blocks plus per-store saved designs; a Rust copy
would drift from the admin previews the owner checks; and rendering is not where the memory goes.
Parity for these jobs compares the exact SES/Graph request bodies against fake HTTP servers.

**Built (24 Dec):** `render/render.ts` is the render step: a Bun child process of worker-rs
(`src/render.rs`), JSON lines on stdin/stdout. `email` applies the store's brand and saved design
exactly like `withEmailBrand`/`withEmailDesigns` and runs `renderEmail`; `whatsapp` returns
`buildPayload`; `switchable` lists the messages a merchant can switch off. Env `RENDER_CMD` (bun),
`RENDER_SCRIPT`. `src/deliver.rs` is `deliverMessageTo` in Rust: switched-off check, suppression list
(login codes still go), `chooseSender` From/Reply-To, SES v2 SendEmail signed with SigV4 in Rust
(`src/ses.rs`, key order as the AWS SDK writes it), one `notification` row. Parity: 7 cases, exact
SES bodies including the full React Email HTML, all same. Only the platform sender is ported: a
store with its own channels (own SES, WhatsApp) makes the Rust path refuse with an error, so jobs
for those stores stay on TS until those channels are ported. `worker-rs deliver` runs one case.

**Built later on 24 Dec:**
- Store-owned channels (`storeNotificationChannels`): a store's own SES (its keys decrypted in
  Rust, `src/secrets.rs`, v1 and v2 blobs plus `SETTINGS_SECRET_PREVIOUS`) and WhatsApp (Graph
  v26.0, `WHATSAPP_GRAPH_URL` overrides the base). Invalid configs and unknown app ids are dropped
  like TS. Parity: 7 more delivery cases (d8-d14), exact SES and Graph bodies, same.
- Order messages (`deliverNotification` + `buildTemplateData`, `src/order_notify.rs`): lines with
  pictures, shipping, GST rows, parcels, delivered label, payment ref, bank-transfer instructions,
  signed order link, returns link (zod policy stays in TS: render op `returnsLink`), store credit
  used, template guards, resend/requires, one row per channel. Refused (a clear error, so TS
  keeps them): balance payments, draft invoices, returns/refunds/shipping-update/claim/COD-confirm
  templates, and stores with the Affiliates or GST invoices apps (their email extras run in the TS
  plugin host). Parity: 14 order cases (o1-o14), same.

## Migrations

The worker does **not** run migrations (the brief assumed it did). A one-shot `migrate` service in
`deploy/docker-compose.prod.yml` (lines 262-275, `bun run packages/db/src/migrate.ts`) runs them,
and every app waits for it. A comment in the disabled `.github/workflows/release.yml` still says
"worker first: it runs migrations"; that comment is out of date.
