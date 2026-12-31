# worker-rs: plan and progress

A Rust (tokio) worker that takes over background jobs from `apps/worker` one at a time. It
reads and writes the same BullMQ queues in Dragonfly and the same Postgres, so either worker can
run a job. **It is off**: nothing in deploy starts it, and TS runs every job until a name is
put in `RUST_WORKER_JOBS`.

## How a job moves from TS to Rust

1. Add the sweep name to `RUST_WORKER_JOBS` (comma list) on **both** workers.
2. The TS worker (`apps/worker/src/sweeps.ts`) then schedules that sweep on `{system}-sweeps-rs`
   and removes its scheduler from `{system}-sweeps`. A job of that name still on the old queue
   answers `{movedToRust:1}` and does nothing.
3. `worker-rs run` consumes `{system}-sweeps-rs` (concurrency 6, the same as TS) and runs only
   names on its own list. To move a job back, remove the name from both and restart.

Queue-level moves for the other queues (notifications etc.) are not built. The idea: a
`queue:<name>` entry would make TS skip starting that worker and Rust start it instead.

## What is built

- `src/bull/`: a BullMQ 5.81.5-compatible worker and producer. It runs BullMQ's own Lua scripts
  (copied by `tools/extract-lua.ts`; `--check` verifies the copies against the installed package),
  with msgpack packed like msgpackr. It covers moveToActive, lock renewal, completed/failed, retries
  with fixed/exponential backoff, delayed jobs, unrecoverable errors, removeOnComplete/removeOnFail,
  stalled-job recovery every 30 s, job schedulers (`every` and cron `pattern` with time zone), and
  adding standard, delayed and prioritized jobs.
  Per-store fairness (`src/bull/fair.rs`, `WorkerOpts::fair`) is built and tested, but no queue
  consumer uses it yet. Not built (no sweep needs them): rate limiter, legacy repeatable jobs,
  parent/child flows.
- `src/db.rs`: deadpool + tokio-postgres pool and `with_store` (a transaction with
  `set_config('app.store_id', ..)` for RLS). It is the same pattern as `apps/storefront-rs`;
  move both into one shared crate later.
- `src/jobs/`: 16 sweeps (now cart-suggestions and rollouts-tick too), the outbox relay, the
  back-in-stock job body and the heartbeat queue ported (see [jobs.md](jobs.md)).
- `crates/commerce-rules/` (repo root): code shared by storefront-rs and worker-rs. Today: the
  cart buy rule with pre-order campaigns (`preorder.rs`) and ICU `localeCompare` order (`collate.rs`).
- `src/ses.rs`, `src/render.rs`, `src/deliver.rs`, `render/render.ts`: message sending (SES with
  SigV4, the TS render step, `deliverMessageTo` with platform SES, a store's own SES and WhatsApp);
  `src/secrets.rs` decrypts stored app secrets; `src/order_notify.rs` is `deliverNotification`
  for order messages. See jobs.md "Message rendering".
- Stalled jobs: a job whose `defa` (deferred failure) the stalled checker set is failed without
  running, as BullMQ does.
- `src/main.rs`: `worker-rs list | once <sweep> | deliver <store> <template> <case> | notify <store> <case> | restock <store> <variant> | cart-facts <store> | test-queue <queue> | run`.
  `once outbox-relay` runs one relay tick (its own queue in TS, so not in the sweep list).
  Env: `REDIS_URL`, `BULL_PREFIX`, `DATABASE_URL`, `POOL`, `RUST_WORKER_JOBS`, `SETTINGS_SECRET`
  (+ `_PREVIOUS`), `STOREFRONT_URL`, `WHATSAPP_GRAPH_URL`, `RENDER_CMD`, `RENDER_SCRIPT`.

## Tests

- `cargo test`: unit tests (msgpack bytes, backoff, cron, JS date helpers, ledger replay, IndexNow body).
- `bun apps/worker-rs/tools/queue-harness.ts <worker-rs.exe>`: the same 10 jobs (plain, retries,
  exponential failure, unrecoverable, delayed, own keep settings, custom id, `every` scheduler, cron
  scheduler) run through a TS bullmq Worker and through Rust under a test prefix. The final job hashes
  are compared with times masked. Result: identical. Also stalled-job recovery (a worker that dies
  mid-job, maxStalledCount 1 and 0): identical.
- `python apps/worker-rs/tools/parity/run.py <worker-rs.exe> [sweep ...]`: builds a fixture DB from
  the migrated template `commerce_test_core`, clones it twice, runs the TS sweep on one copy and the
  Rust sweep on the other, and compares every touched table, the result object, the jobs added to
  Dragonfly (test prefixes), the Redis keys, and the outgoing HTTP requests (a fake server; the real
  address is never called; SES requests have their SigV4 signature checked). It drops its databases
  at the end. Result on 24 Dec night: 42 of 42 same (14 sweeps, 14 message deliveries, 14 order
  messages). 25 Dec: see the full-run line in the handoff note (cart-suggestions with its facts,
  back-in-stock restocks, outbox relay and its routes check, rollouts-tick, 12 more order messages).

- `bun apps/worker-rs/tools/fair-harness.ts <worker-rs.exe>`: per-store fairness. Two stores'
  jobs and platform jobs through a TS `fairProcessor` worker and through Rust (one job per store
  at a time, concurrency 3): same counts and attempts (a job put back keeps its attempts), each
  store never ran two at once, the second store was not stuck behind the busy one, no `fair:`
  keys left. Then one TS and one Rust worker on one queue: the cap held across both. Identical
  (25 Dec); queue-harness still identical after the `moveToDelayed` change.

- `bun apps/worker-rs/tools/e2e.ts <worker-rs.exe>`: the TS `scheduleSweeps` puts schedulers on
  `{system}-sweeps-rs`, `worker-rs run` runs them, a job not on the list answers `{unknown:1}`, the
  shared queue is untouched, and the heartbeat job hash from Rust equals the one from TS. Passes.

Build with a small PC: `cargo build -j 2` and your own `CARGO_TARGET_DIR`.

## Next, in order

Done on 24 Dec: e2e script, stalled test, heartbeat, search-console, social-due,
affiliate-commissions, emails-stopped, render step + delivery, own SES + WhatsApp channels,
review-requests, order messages (data prep), home-cards.
Done on 25 Dec: cart-suggestions (shared buy-rule crate), back-in-stock job body, outbox relay,
rollouts-tick, return / claim / refund / shipping-update / COD-confirm order messages.

1. The queue-level move (per-store fairness is built, 25 Dec), then the notifications and
   back-in-stock consumers in Rust: a `queue:<name>` entry, TS starting that Worker paused, Rust
   starting it with `fair::queue_limits` (about a day with an e2e test). Only when the owner asks.
2. Done 25 Dec: automations-tick (the tick, run start with plan metering and owner alerts,
   Growth's sweeps) and seo-weekly-email. Done 25 Dec (later): the trigger and step queues as
   Rust queue workers (`automations-trigger`, `automations-step`, off). Left in TS on purpose:
   the actions that send or call out (email, WhatsApp, HTTP), order fulfil / cancel (stock,
   store credit, coupon uses, status recompute), rich extra fields and app actions, approvals and
   Growth runs; Rust hands those runs to TS through the render step. Done 25 Dec (later still):
   order hold / release, manual collections, plain extra fields (`records.rs`). Porting a further
   action = one arm in `step.rs` + a parity run.
3. Done 25 Dec: apps' email extras (Affiliates invite, GST invoices links and PDFs) through the
   render step's `emailExtras`. Parity runs bun with `--no-env-file` (`RENDER_ARGS` for the
   render step) so the repo's .env never reaches a test.
4. loyalty-points (the v2 engine, 3-4k lines of TS).
   Done 25 Dec: bug-report-sync (fake GitHub in parity), marketing-tick, social-routines.
   Done 25 Dec (later): the campaign send queue (`marketing-send`, a Rust queue worker, off) and
   the old automations' due runs (`processDueRuns`) walked natively in the tick; the render step
   only builds the messages (`marketingMessage`, `marketingEmail`, `marketingWhatsapp`) and reads
   the steps and merge facts (`automationSteps`, `automationFacts`); Rust checks consent, makes
   personal codes, writes rows and sends.
   Skipped on the owner's word: review-summaries (AI). Held on the owner's word: refund-sync,
   preorder-balance, payment-fees, courier-charges, unpaid-order-expiry (money jobs).
5. Class C polls (payment-fees, courier-charges, refund-sync, shipping-tracker) against
   fake gateways. fx-rates, whatsapp-app-sync and shipping-tracker (all 12 tracked couriers +
   applyTracking) are done (25 Dec). Left in shipping-tracker: a replacement paid with store credit.
8. Done 25 Dec: member-daily-summary, member-reports, inbox-chat-emails (render step op
   `composeReport`). seo-weekly-email waits on the SEO audit.
6. The outbox relay's sales-store billing side effects (mark plan / usage / app bills paid, AI
   top-ups, signup invites; half a day to a day). Until then that store stays on the TS relay.
7. Deploy: a Rust image and a compose service, only when the owner asks. The image carries the
   render step since 31 Dec (bundled render.js + Bun, apps/worker-rs/Dockerfile); compose not done.

## Design note: per-store fairness (`fairProcessor`) in Rust

Built on 25 Dec as below (`src/bull/fair.rs`, `tools/fair-harness.ts`, `queue_limits.json` with
the `queue-limits` parity case). Two choices made while building: the check runs inside
`Worker::process` (not a processor wrapper), because putting a job back needs its lock token,
and "delayed" is a plain early return there instead of a `JobError::Delayed` arm. No queue
consumer is switched over. What TS does (packages/queue/src/fair.ts), and how Rust will
match it so both workers can share one queue during a move:

- **Slots.** A Redis sorted set per queue and store, `fair:<queue>:<storeId>`, one member per
  running job (`<jobId>:<token>`), scored by lease expiry (now + `leaseMs`, default 60 s).
  Taking a slot is one MULTI/EXEC: `ZREMRANGEBYSCORE key -inf now`, `ZADD key now+lease holder`,
  `ZCARD key`, `PEXPIRE key 2*lease`. Count above `perStore`: `ZREM` the holder and back off.
  Rust uses the same key, member format and commands (`redis::pipe().atomic()`), so a TS job and
  a Rust job of one store count against the same cap. MULTI, not Lua, as TS (Dragonfly).
- **Backing off.** A job whose store is full goes back to delayed for `retryDelayMs` (1.5 s) plus
  0-100% jitter without using an attempt: BullMQ's `job.moveToDelayed(ts, token)` then
  `DelayedError`. In Rust: the `moveToDelayed` script with `skipAttempt = 1` (today's
  `move_to_delayed` counts the attempt for backoff retries; it gets a flag), and the worker loop
  treats the result as neither completed nor failed (a `JobError::Delayed` arm next to `Fail` and
  `Unrecoverable`) and does not touch the lock afterwards.
- **Leases.** While the job runs, renew with `ZADD key XX now+lease holder` every
  max(1 s, lease/3) (a tokio interval beside the lock renewal); on finish `ZREM`, errors ignored.
  A crashed worker's slot lapses after the lease.
- **Jobs without `storeId`** run with no slot, as in TS.
- **Limits.** `QUEUE_LIMITS` (packages/queue/src/index.ts) copied as a table beside the queue
  names, with a parity test that prints the TS table (like `routes.json`), so the caps never
  drift. Notifications 5 / 3 per store, back-in-stock 2 / 1, app events 3 / 2, and so on.
- **Harness.** Extend tools/queue-harness.ts: one store with more jobs than its cap and a second
  store, both run through a TS `fairProcessor` worker and through Rust; compare the order of
  completion by store (rough round-robin), the attempts made (backed-off jobs keep theirs), the
  delayed set while full, and that the `fair:` key is empty at the end. Then a mixed run (one TS
  and one Rust worker on the same queue) to show the cap holds across both.
- **Queue-level move** (separate step): a `queue:<name>` entry in `RUST_WORKER_JOBS` makes TS
  create that queue's Worker paused (as `heartbeat` does today) and Rust start it with the same
  concurrency and fair limits. Moving back: remove the entry on both and restart.
