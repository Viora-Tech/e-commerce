# worker-rs batch 2: the two app queues (app-events, app-jobs), off unless listed (2 Jan 2027)

Branch `agent-worker2` (from `origin/dev` 444070c7b). Nothing switches on by itself: each queue
moves only when its name is in `RUST_WORKER_JOBS` on both workers (unset on live).

## What was left, and what this batch picked

From the inventory (`2027-01-03-worker-rs-inventory.md`): no plain DB sweep was left. Every sweep is
ported except domain-verify / domain-certificate, and the missing queues were app-events, app-jobs,
domain-route, media-process, media-video and theme-screenshot. The two app queues were the only ones
that need no new crate, no outside service faked in Rust and nothing new in the image: their bodies
are each installed app's TS plugin code, which the render step can already run (it has run
`dispatchAppJob` for the outbox relay, Search Console and social since 25 Dec).

## What changed

- `apps/worker-rs/src/jobs/queue_workers/app_events.rs` (new): consumers of `{apps}-events` and
  `{apps}-jobs`, fair per store with `QUEUE_LIMITS.appEvents` (3, 2) / `appJobs` (4, 2) as TS.
  Native: the queue, retries, `KEEP_FINISHED`, the `appJobRun` log line (`app job done` /
  `app job failed`, same fields in the same order, never the job data or error text), and the
  `isFinalJobFailure` rule of the two `failed` listeners. Render step: `dispatchAppEvent`
  (`appEventRun`), `dispatchAppJob` (`appJobRun`), `recordAppEventFailure` (`appEventFailed`),
  `dispatchAppJobFailure` (`appJobFailed`).
- `apps/worker-rs/render/render.ts`: the four ops. Deps as apps/worker/src/index.ts builds them:
  `SETTINGS_SECRET`, `STOREFRONT_URL` (loadEnv's default `http://localhost:3100` when unset), and for
  app jobs the `{media}-process` queue (`mediaProcessQueue(REDIS_URL)`), made once per child.
- `apps/worker-rs/src/bull/worker.rs`: `WorkerOpts.on_failed` (`FailHook`), BullMQ's
  `worker.on('failed')`: called after every failed attempt (processor error, fair-slot error, and a
  job stalled out, `defa`) with `attemptsMade` one higher, as BullMQ emits it; runs in its own task.
  None for every other queue, so nothing else changes.
- `apps/worker-rs/src/render.rs`: `queue_op_raw` returns the render step's answer with `ok: false`
  (the app queues fail the job with the TS error's own message, no `render step:` prefix, so
  `failedReason` and the problem shown on Installed apps are the TS words). Other calls unchanged.
- `apps/worker/src/app-events.ts`: both Workers start unstarted (`autorun: false`) when their name is
  on `RUST_WORKER_JOBS`, the pattern of the other moved queues. The TS `failed` listeners stay
  attached but never fire on an unstarted worker.
- Docs: `apps/worker-rs/docs/jobs.md` (the two Table 2 rows, the switch-on row, removed from "Stays on
  TS") and the inventory note's counts.

## Counts after this batch

| group | total | ported | partial | missing |
|---|---|---|---|---|
| sweeps | 41 | 34 | 5 | 2 |
| queue workers | 23 | 12 | 7 | 4 |
| listeners | 2 | 2 | 0 | 0 |
| webhook server | 4 | 0 | 0 | 4 |
| **all** | 70 | 48 | 12 | 10 |

## Skipped, and why

- domain-verify, domain-certificate, domain-route: live DNS / TLS / Cloudflare for SaaS / Dokploy;
  a Rust DNS resolver is a new crate and no fakes exist to prove parity. Routing them through the
  render step needs `loadEnv` there (it throws on a bad env) for no gain.
- media-process (sharp in the shared render child), media-video (ffmpeg not in the image),
  theme-screenshot (Chromium): unchanged reasons in jobs.md.
- webhook server: HTTP, belongs with api-rs.
- The partial ones (money sweeps, AI, Conversions API, catalog sync) stay partial on purpose.

## Switch-on

app-events first: add `app-events` to `RUST_WORKER_JOBS` on worker-rs (it needs every variable the
installed apps read in the TS worker: storage, `STOREFRONT_URL`, `REDIS_URL`, the Shopify import /
Search Console / social keys), restart, then on the TS worker and restart. Check `{apps}-events`
jobs complete and Installed apps shows no new problems. app-jobs a day later the same way; watch the
render child's memory during a Shopify import batch (it shares the child with messages and money
steps). Between the two restarts both workers consume: harmless, BullMQ hands each job to one.
Rollback in reverse order.

## Checks run

- `cargo test` (worker-rs): see the commit report; new unit tests: the final-failure rule (attempts
  spent, no `attempts` means 1, stalled out whatever the count, case-insensitive) and the run line's
  fields and order without job data.
- apps/worker: tsc (TypeScript 7, `--checkers 2`) clean with the change; `memory-guard.test.ts` 17
  passed. render.ts: `bun build --no-bundle` transpiles.

## Unverified

- No database or Redis here: neither queue was run end to end, and no parity case was added (the
  harness `queue-jobs` runs the processor only, not the `failed` listener). Before switching on, a
  `queue:app-jobs` parity case with an invoices PDF job and a failing import job would prove the
  rows and the recorded problem.
- **Done later the same day** (branch `agent-wparity`, note `2027-01-02-rs-worker-app-queues-parity.md`):
  the harness now runs the `failed` listener after a failed attempt for both app queues, and
  `queue:app-events` (6 jobs) and `queue:app-jobs` (8 jobs) are the same as TS: results, error
  text, listener ran / skipped, the worker's log lines, `app_installation`, `invoice`,
  `shopify_import_run`. Still not run: a real BullMQ consumer end to end (the harness calls the
  processor and listener directly) and a PDF actually drawn.
