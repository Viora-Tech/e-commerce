# worker-rs: everything that can move is ported (1 Jan 2027)

Branch `feat/worker-rs-finish` (from `d1f792e3a`, batch-jan1). Nothing is switched on: a job moves
only when its name is in `RUST_WORKER_JOBS` on both workers. The switch-on table (env, risk, live
check, rollback per name) is at the end of `apps/worker-rs/docs/jobs.md`.

## Inventory after this change

- TS sweeps: 41. worker-rs runs 39 (`worker-rs list`). Left on TS: `domain-verify`,
  `domain-certificate`.
- TS queue workers: 23 (the heartbeat plus 22 queues; the sweeps worker not counted). worker-rs can take
  17 of them. Left on TS:
  `media-process`, `media-video`, `theme-screenshot`, `app-events`, `app-jobs`, `domain-route`.
  `theme-convert` is Rust only.
- The reasons for what stays were checked again; they are in jobs.md, "Stays on TS".

## What changed

- **review-summaries** (the last TS-only sweep that could move): `src/jobs/review_summaries.rs`.
  Rust lists the stores, checks the Reviews app and keeps the per-store error rule; each store's
  `refreshStore` runs in the render step (new op `reviewSummaries`, the same function apps/worker
  runs; `refreshStore` is now exported). Same pattern as the AI queues: the Vercel AI SDK's request
  bodies can't be matched from Rust.
- **outbox-relay queue**: worker-rs can now consume `{outbox}-relay` (ticks and `{ storeId }` nudges,
  `outbox_relay::processor` / `run_for`). With the name listed, the TS Worker starts unstarted and
  TS keeps relaying only the platform sales store on its own 5 s clock (`salesStoreRelay`), because
  that store's plan orders run billing side effects that stay TS.
- **Bug fixed: memory guard could start a handed-over queue in TS.** The guard `resume()`s workers
  after a slow spell, and BullMQ's `resume()` starts a worker that never ran, so any queue moved to
  worker-rs (notifications, marketing-send, ...) would have been consumed by both workers after the
  TS worker's first memory spike. Workers with `autorun: false` are now left out of the guard
  (apps/worker/src/memory-guard.ts + a test).
- `worker-rs outbox-relay-store <storeId>`: one nudge, for the parity harness.
- Parity harness: cases `review-summaries` and `outbox-relay:nudge`.
- jobs.md: rows 17 and outbox-relay, and the new "Switch-on" section.

## Checked

`python apps/worker-rs/tools/parity/run.py <worker-rs.exe> <case>` on throwaway databases
(`commerce_test_wrs_*_fin`, dropped after), 1 Jan:

- `SAME review-summaries`: result `{"stores": 5, "written": 18}` both; review_summary (31 rows) and
  ai_usage the same; 0 requests (AI_PROVIDER=mock). Covers written, cleared (under 3 reviews, a
  hidden and an empty review), the 20-a-tick cap, summaries off, Reviews not installed, writer off
  and out of allowance (reason saved, store stops), all fresh.
- `SAME outbox-relay`: 3 stores, 85 dispatched, 1 failed; 64 jobs same; IndexNow redis same.
- `SAME outbox-relay:nudge`: 1 store, 34 dispatched, 1 failed; 59 jobs same.
- Still the same after the render.ts change: `queue:ai-bulk-write`, `queue:purchase-documents`,
  `queue-limits`.
- `outbox-routes` printed DIFF in the harness only because it runs `consts.ts` from packages/core,
  where this worktree's sources resolve packages from the main checkout; run from the worktree root
  the routes equal `routes.json`.
- `cargo test`: 112 passed. `cargo clippy`: no warnings in the changed files (38 older ones elsewhere).
- TS (in wt-spa, files copied in and restored): apps/worker typecheck clean; `memory-guard.test.ts`
  and `sweeps.test.ts` 32 passed; biome clean on the five changed worker files. The render step and
  ts-run.ts are in no tsconfig; they ran in the parity cases above.

## Left

- Switching on: follow jobs.md "Switch-on". worker-rs needs the render step env (`DATABASE_URL_OWNER`,
  `REDIS_URL`, AI keys for the AI jobs) as `${{shared.X}}` links; the simplest is every shared
  variable apps/worker uses.
- Never put a name on the TS worker's list that the running worker-rs doesn't know: TS moves the
  sweep away and nobody runs it (worker-rs logs the ignored name at start).
