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
- `src/jobs/`: 8 sweeps ported (see [jobs.md](jobs.md)).
- `src/main.rs`: `worker-rs list | once <sweep> | test-queue <queue> | run`.
  Env: `REDIS_URL`, `BULL_PREFIX`, `DATABASE_URL`, `POOL`, `RUST_WORKER_JOBS`.

## Tests

- `cargo test`: unit tests (msgpack bytes, backoff, cron, JS date helpers, ledger replay, IndexNow body).
- `bun apps/worker-rs/tools/queue-harness.ts <worker-rs.exe>`: the same 10 jobs (plain, retries,
  exponential failure, unrecoverable, delayed, own keep settings, custom id, `every` scheduler, cron
  scheduler) run through a TS bullmq Worker and through Rust under a test prefix. The final job hashes
  are compared with times masked. Result: identical.
- `python apps/worker-rs/tools/parity/run.py <worker-rs.exe> [sweep ...]`: builds a fixture DB from
  the migrated template `commerce_test_core`, clones it twice, runs the TS sweep on one copy and the
  Rust sweep on the other, and compares every touched table, the result object, the jobs added to
  Dragonfly (test prefixes), the Redis keys, and the outgoing HTTP requests (a fake server; the real
  address is never called). It drops its databases at the end. Result on 24 Dec: 8 of 8 same.

- End to end (24 Dec, by hand): `worker-rs run` with `BULL_PREFIX=wrse2e RUST_WORKER_JOBS=api-activity-prune`
  on a throwaway copy of the test DB. A BullMQ scheduler (`upsertJobScheduler`, every 1.5 s, as
  `scheduleSweeps` makes it) on `{system}-sweeps-rs` ran twice in Rust and completed; a job not on the
  list answered `{unknown:1}`. Not scripted yet.

Build with a small PC: `cargo build -j 2` and your own `CARGO_TARGET_DIR`.

## Next, in order

1. Script the end-to-end `run` test, and add a stalled-job test to the queue harness.
2. More class A: heartbeat, cart-suggestions / search-console-sweep / social-due-posts (lister +
   enqueue), home-cards, affiliate-commissions (money + outbox, port carefully), automations-tick.
3. One class B job with the TS render step (emails-stopped or inbox-whatsapp-send), compared on
   the exact SES/Graph request bodies through fake servers.
4. Class C polls (payment-fees, courier-charges, refund-sync, fx-rates) against fake gateways.
5. Deploy: a Rust image and a compose service, only when the owner asks. Not done.
