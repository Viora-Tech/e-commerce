# worker-rs: parity for the two app queues, failure path included (2 Jan 2027)

Branch `agent-wparity` (from `origin/dev` 9e64fe4db). Follows `2027-01-02-rs-worker-batch-2.md`,
which ported `{apps}-events` and `{apps}-jobs` without a parity case. Nothing switches on: both
stay off until their names are in `RUST_WORKER_JOBS`.

## What changed

- `apps/worker/src/app-events.ts`: the processor body and the two `failed` listeners moved into
  exported functions, behaviour unchanged: `runAppJob(deps, job)` (dispatch + the `appJobRun`
  line), `onAppEventFailed(deps, job, error)` and `onAppJobFailed(deps, job, error)` (return the
  handler's promise, or undefined when skipped). The Workers call them as before
  (`worker.on('failed', (job, error) => void onAppJobFailed(deps, job, error))`).
- `apps/worker/src/app-events.test.ts` (new, 7 tests): the run line's exact JSON text, `no
  handler`, `app job failed` with the next attempt number and no job data, the listener decision
  (retry left, last attempt, no `attempts`, stall-out, no data; uses the real `isFinalJobFailure`)
  and the listeners' error lines.
- `apps/worker-rs/src/jobs/queue_workers/app_events.rs`: the log lines go through a sink
  (`LogSink`, `print_line` in the worker), `run_job_logged`, and the listener split into
  `listener_request` (the decision and the render step request), `listener_error_line` and
  `failed_listener`; `on_failed` uses them (same behaviour). New `harness_case`. New unit tests
  `listener_decision_like_ts`, `listener_error_lines_in_ts_order` with the same cases and text
  as the TS test.
- `apps/worker-rs/src/jobs/queue_workers/mod.rs`: `harness` sends the app queues to `harness_case`.
- `apps/worker-rs/tools/parity/ts-run.ts`: `queue:app-events` / `queue:app-jobs` run the same TS
  functions with the deps the render step builds; `logger.info/warn` captured for the four worker
  lines (`ms` as "<ms>", an Error as its message).
- `apps/worker-rs/tools/parity/run.py`: `ap_fixtures` (a store with GST invoices + Shopify import,
  a store with no app, a recorded invoice, a running and a cancelled import run) and the two cases.
  A case may carry `failedReason` (a job failed without running: a stall-out).
- Docs: `apps/worker-rs/docs/jobs.md` (both Table 2 rows, the switch-on row's env list), the
  batch-2 note's "Unverified".

## How the failure path is proven

Each case runs the attempt, and on a failure runs the `failed` listener as BullMQ calls it
(`attemptsMade` one higher, the job's `attempts`), on both sides, then the harness compares:
result or error text, listener `ran` / `skipped`, the worker's log lines (message + fields in order),
the rows (`app_installation` with `last_error`, `invoice`, `shopify_import_run`) and outgoing
requests (0). Both sides run on the harness's frozen clock, so `last_error_at` etc. compare exactly.

`queue:app-events` (6 jobs): GST invoices `order.cancelled` for an order it never invoiced (ran),
no app installed (ran []), a hook that throws (order id `not-a-uuid`) with a retry left (skipped, no
row) and on its last attempt (row: the drizzle error text), a fan-out job's last attempt (no
pluginId: listener runs, nothing recorded), a stall-out on attempt 1 of 5 (recorded).

`queue:app-jobs` (8 jobs): GST invoices `render` on a recorded invoice (`app job done` ok), a
missing invoice with a retry left (`app job failed` attempt 1, skipped) and on its last attempt
(attempt 3, problem recorded, no `jobFailed` handler), bad data with no `attempts` (final at once,
the zod message recorded), a job name the app lacks and an app not installed (`no handler`), the
importer's `run` on a cancelled run (ok), an import stalled out (`jobFailed` ends the run `failed`
with "The import stopped unexpectedly ...", problem recorded).

## Checks run

- Parity (local Docker Postgres + Dragonfly, fakes only), from the wt-tsc copy:
  `SAME queue:app-jobs` (app_installation 0->2, invoice 3->3, shopify_import_run 6->6, requests
  0/0), `SAME queue:app-events` (app_installation 0->2). Also `queue:mobile-push` and
  `queue:back-in-stock` re-run: SAME (the shared harness code still works).
- `cargo test` (worker-rs): 135 passed.
- apps/worker: `vitest run src/app-events.test.ts` 7 passed; tsc (TypeScript 7, `--checkers 2`)
  clean.

## Not proven

- A real BullMQ consumer end to end (retries, backoff, `failedReason` in the job hash, fair slots):
  the harness calls the processor and the listener directly. That part is the shared
  `bull::Worker`, proven by the other queue cases, plus `WorkerOpts.on_failed` (new in batch 2).
- A PDF actually drawn (the recorded invoice has none); the render is the same TS code in both.
- The listeners' own error lines (`app event failure could not be recorded`, `app job failure
  handler failed`): unit tests on both sides only (the DB write would have to fail). worker-rs
  prints the error as its message; TS's logger gets the Error (name, message, stack).
- Log format: worker-rs prints `message {json}`; TS prints an evlog event. Fields and order match,
  the framing does not (same as every worker-rs line).

## Switch-on checklist (app-events first, app-jobs a day later)

1. Deployed worker-rs image contains this commit and 9e64fe4db (check the start log for no
   `has not ported; ignored` about `app-events` / `app-jobs`).
2. worker-rs env, beyond "always" in jobs.md: `RENDER_CMD` / `RENDER_SCRIPT` (image),
   `DATABASE_URL_OWNER`, `REDIS_URL`, `SETTINGS_SECRET`, `SETTINGS_SECRET_PREVIOUS`,
   `STOREFRONT_URL`, storage (`R2_*` / `S3_*` as apps/worker), MAIL (invoice emails, app
   `ctx.notify`), AI (social captions, Reviews), `SHOPIFY_APP_CLIENT_ID` / `_SECRET`,
   `GOOGLE_SEARCH_CONSOLE_CLIENT_ID` / `_SECRET`, `GSC_GOOGLE_*`, `MERCHANT_GOOGLE_*`,
   `META_APP_ID`, `META_APP_SECRET`, `META_SOCIAL_CONFIG_ID`, `MEILISEARCH_*` if apps/worker has
   them. Simplest: link every shared variable apps/worker uses.
3. Add `app-events` to `RUST_WORKER_JOBS` on worker-rs, restart; then on the TS worker, restart.
4. Check: `{apps}-events` completed keeps moving, failed near the usual rate; Installed apps shows
   no new problems; a paid order still gets its GST invoice queued/issued.
5. A day later the same for `app-jobs`. Check `app job done ... "outcome":"ok"` lines, an invoice
   PDF renders, a Shopify import batch finishes; watch the render child's memory during an import.
6. Rollback: take the name off the TS worker first, restart; then off worker-rs.
