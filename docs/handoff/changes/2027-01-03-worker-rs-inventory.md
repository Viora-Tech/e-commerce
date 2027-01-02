# worker-rs: full inventory against the TS worker, and the two listeners ported (3 Jan 2027)

Branch `agent-worker` (from `origin/dev` 3859ad2a3). Nothing is switched on: every Rust job runs
only when its name is in `RUST_WORKER_JOBS` (off on live). Detail per job, env and switch-on steps:
`apps/worker-rs/docs/jobs.md`.

Source read: `apps/worker/src/index.ts` (every `create*Worker`, the `sweepList`, the schedulers,
the Hono app and the process-level starters), `packages/queue/src/index.ts`, and
`apps/worker-rs/src/jobs/mod.rs` (`names()`, `queue_jobs()`, `listener_jobs()`).

Legend: **ported** = Rust runs the whole job (messages may be rendered by the TS render step, the
agreed seam for React Email). **partial** = Rust runs the queue / lister / plain DB steps and hands
the core to the TS render step (the exact TS code runs there). **missing** = TS only.
Sensitive = moves money, sends to customers or merchants, books couriers, or answers webhooks.

## Counts

| group | total | ported | partial | missing |
|---|---|---|---|---|
| sweeps (`{system}-sweeps`) | 41 | 34 | 5 | 2 |
| queue workers | 23 | 12 | 7 | 4 |
| process listeners (not BullMQ) | 2 | 2 (new here) | 0 | 0 |
| webhook server (HTTP, not jobs) | 4 route groups | 0 | 0 | 4 |
| **all** | 70 | 48 | 12 | 10 |

Plus `theme-convert`, a Rust-only queue with no TS twin. Not counted (no port needed): the TS
schedulers (heartbeat 60 s, outbox 5 s, channel-sync 6 h / 24 h, the sweep schedulers; they only
add jobs and stay in TS by design), the memory guard (Node heap), `trimFinishedJobs` (boot trim of
jobs kept before `KEEP_FINISHED`; worker-rs applies `KEEP_FINISHED` on every job it finishes,
`bull/worker.rs`), and the one-off boot retirements (`retireAbandonedSweep`, `retireQueue`).

## Sweeps (41)

Ported (34): shipping-tracker, store-credit-expiry (sensitive: ledger), emails-stopped (sensitive:
email), payment-fees (sensitive: gateway reads), courier-charges, refund-sync (sensitive: refunds),
sender-email-verify, marketing-tick (sensitive: campaigns), automations-tick, import-snapshot-cleanup,
review-requests, cart-suggestions, affiliate-commissions (sensitive: payouts), loyalty-points
(sensitive: points, store credit, emails), member-daily-summary (email), inbox-chat-emails (email),
member-reports (email), home-cards, search-console-sweep, social-due-posts, social-routines,
seo-weekly-email (email), indexnow, automations-prune, pixels-prune, api-activity-prune,
store-activity-prune, shopify-token-sweep, whatsapp-app-sync, retention-prune, rollouts-tick,
fx-rates, media-video-backfill, bug-report-sync.

Partial (5, all sensitive): order-push (courier bookings), unpaid-order-expiry (cancels, gateway
checks, emails), preorder-balance (payment links, emails), billing-sweep (charges merchants): the
money steps run as TS `money:*` ops in the render step. review-summaries: the AI call runs in the
render step (the Vercel AI SDK's request bodies cannot be matched from Rust).

Missing (2, sensitive/infra): domain-verify, domain-certificate.

## Queue workers (23)

Ported (12): heartbeat, outbox-relay (sensitive: fans out every side effect; the platform sales
store stays TS), notifications (sensitive: order email/WhatsApp), marketing-send (sensitive),
automations-trigger, automations-step (sensitive; actions other than tags/notes/holds/collections/
plain fields are handed to TS mid-run), pixels-order, back-in-stock (sensitive: customer messages),
inbox-whatsapp-send (sensitive), push, mobile-push, store-export.

Partial (7): pixels-send (Conversions API body in TS), channel-sync (catalog syncs in TS),
ai-bulk-write, inbox-ai-reply, purchase-documents (model calls in TS), app-events and app-jobs
(2 Jan, batch 2: Rust consumes the queues, the apps' own handlers run in the render step's plugin
host; see `2027-01-02-rs-worker-batch-2.md`).

Missing (4): domain-route (sensitive/infra: Dokploy + Cloudflare for SaaS), media-process (sharp),
media-video (ffmpeg), theme-screenshot (Chromium).

## Process listeners: ported in this change

Both were "stays on TS" because they are not queue jobs. They are plain (a listener, a DB read,
HTTP calls behind a seam), so they are now in worker-rs, opt-in by name like the rest:

- **edge-purge** (`src/jobs/edge_purge.rs`): `startEdgePurge` + `EdgePurgePlan` +
  `purgeCloudflareHosts` / `purgeCloudflareZone`. Same quiet window (5 s), max wait (30 s), gap
  (30 s), soft delay (60 s), 30 hostnames a call lower-cased and de-duplicated, 1 s tick, a failed
  store noted again, zone purge once after a lost listener comes back, two zone purges (30 s,
  120 s) after a storefront start with repeats folded in. Same request: POST
  `/zones/<zone>/purge_cache`, Bearer token only in the header, 8 s timeout, a redirect is an
  error, success only on 2xx with `success: true`, error text never echoes the body. Off without
  `CLOUDFLARE_CACHE_PURGE_TOKEN` + `CLOUDFLARE_ZONE_ID` (same trim rule).
- **storefront-warmup** (`src/jobs/storefront_warmup.rs`): `startStorefrontWarmup`. On
  `storefront-start`, one run 15 s later (a second start before the run begins reuses it), hosts
  from `live_storefront_hosts()`, `/`, `/collections/all`, `/` per host with `?warmup=<ms>`, one at
  a time, 30 s per page, `KoomerceWarmup/1.0`, counted ok only on 2xx with the body read. Only with
  `NODE_ENV=production`.
- `src/store_changes.rs`: `listenStorefrontCache` (named `storefront-cache-v2`, reconnect 1 s to
  30 s, `Live` / `Lost`, the payload parse and the start payload). Both listeners share this one
  connection (TS opens one each). Listens on `DATABASE_URL_DIRECT`, else `DATABASE_URL`, as TS.
- apps/worker/src/index.ts: with `edge-purge` / `storefront-warmup` in `RUST_WORKER_JOBS` the TS
  worker does not start that listener.
- Tests (fakes only, no network): the five `EdgePurgePlan` cases of the TS test plus first-write
  order, the three purge-call cases (30 a call + dedupe + token only in the header, no call for no
  hosts, refused / unsuccessful / not JSON / unreachable), the config rule, the listener state
  (reconnect purge once, start purges folded), one tick with a purged and a failed store; the two
  warm-up cases of the TS test and the start folding; the payload parse.

Switch-on: add the name on worker-rs (with `CLOUDFLARE_CACHE_PURGE_TOKEN`, `CLOUDFLARE_ZONE_ID`,
`DATABASE_URL_DIRECT` as `${{shared.X}}` for edge-purge; `NODE_ENV=production` for the warm-up),
restart, then on the TS worker and restart. Between the two restarts both purge / warm: harmless
(a purge or a page load twice). Rollback in reverse order.

## Left, and what each needs

| job | sensitive | why not ported | what a port needs |
|---|---|---|---|
| domain-verify, domain-certificate, domain-route | yes (merchants' domains) | live DNS lookups, TLS handshakes, Cloudflare for SaaS and Dokploy APIs | a DNS resolver (hickory, new crate), a TLS probe (rustls is in via reqwest but no raw handshake API used yet), Cloudflare custom-hostname and Dokploy clients, fakes for each to prove parity |
| app-events, app-jobs (partial since 2 Jan) | yes (app handlers book couriers, import, publish) | the handlers are each app's TS plugin code; Rust now consumes both queues and forwards each job to the render step (ops `appEventRun` / `appJobRun`, failure ops after the last attempt) | the handlers rewritten in Rust app by app, with per-app parity cases |
| media-process | no | sharp/libvips | an image crate (new) or a separate media container; no memory saved either way |
| media-video | no | ffmpeg | ffmpeg in the worker-rs image |
| theme-screenshot | no | Chromium | Chromium in the image, or keep on TS |
| webhook server: payment gateways, shipments, SES feedback, platform (Meta, Shopify, GitHub) | yes (payments, refunds, couriers) | HTTP endpoints, not jobs; signature checks per provider | belongs with api-rs (HTTP), not the worker; each provider's signature check and handler ported with recorded payloads |
| the partial ones above | mostly yes | the core is TS on purpose (money code shared with admin, AI SDK bodies, Conversions API, catalog builders, Web Push encryption) | see each row in jobs.md |

## Unverified

- No database or Redis here: the two listeners were not run against Postgres `NOTIFY` or a
  real storefront; only unit tests with fakes. Parity harness cases were not added (the harness
  compares DB rows; these write none).
- The TS change in index.ts was not typechecked or run (no node_modules in the worktree).
