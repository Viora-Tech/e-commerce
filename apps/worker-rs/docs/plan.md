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
  Not built (no sweep needs them): rate limiter, legacy repeatable jobs, parent/child flows,
  per-store fairness (`fairProcessor`).
- `src/db.rs`: deadpool + tokio-postgres pool and `with_store` (a transaction with
  `set_config('app.store_id', ..)` for RLS). It is the same pattern as `apps/storefront-rs`;
  move both into one shared crate later.
- `src/jobs/`: 14 sweeps and the heartbeat queue ported (see [jobs.md](jobs.md)).
- `src/ses.rs`, `src/render.rs`, `src/deliver.rs`, `render/render.ts`: message sending (SES with
  SigV4, the TS render step, `deliverMessageTo` with platform SES, a store's own SES and WhatsApp);
  `src/secrets.rs` decrypts stored app secrets; `src/order_notify.rs` is `deliverNotification`
  for order messages. See jobs.md "Message rendering".
- Stalled jobs: a job whose `defa` (deferred failure) the stalled checker set is failed without
  running, as BullMQ does.
- `src/main.rs`: `worker-rs list | once <sweep> | deliver <store> <template> <case> | notify <store> <case> | test-queue <queue> | run`.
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
  messages).

- `bun apps/worker-rs/tools/e2e.ts <worker-rs.exe>`: the TS `scheduleSweeps` puts schedulers on
  `{system}-sweeps-rs`, `worker-rs run` runs them, a job not on the list answers `{unknown:1}`, the
  shared queue is untouched, and the heartbeat job hash from Rust equals the one from TS. Passes.

Build with a small PC: `cargo build -j 2` and your own `CARGO_TARGET_DIR`.

## Next, in order

Done on 24 Dec: e2e script, stalled test, heartbeat, search-console, social-due,
affiliate-commissions, emails-stopped, render step + delivery, own SES + WhatsApp channels,
review-requests, order messages (data prep), home-cards.

1. cart-suggestions: needs the cart's buy rule with pre-order campaigns (`cart/buyable.ts`; a copy
   exists in `apps/storefront-rs/src/actions/preorder.rs`, so move it to a shared crate first),
   `descriptionText`, the prompt-injection guard and box-lines regexes (no look-behind in Rust's
   regex: write by hand), `localeCompare` ordering of collection names, the token and credit
   maths, the AI allowance, and adding the `{ai}-bulk-write` job. About a day with parity.
2. automations-tick with the workflow engine (several days).
3. Notifications queue in Rust: `fairProcessor` (per-store fairness) and a queue-level move, then
   the refused templates (returns, refunds, shipping updates, claims, balance) and the email
   extras of the Affiliates / GST invoices apps.
4. loyalty-points (the v2 engine, 3-4k lines of TS).
5. Class C polls (payment-fees, courier-charges, refund-sync, fx-rates, shipping-tracker) against
   fake gateways. Then outbox-relay and rollouts-tick.
6. Deploy: a Rust image (it also needs bun + the repo for the render step) and a compose service,
   only when the owner asks. Not done.
