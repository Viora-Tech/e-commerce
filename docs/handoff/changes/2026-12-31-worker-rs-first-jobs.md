# worker-rs: first jobs ready to move (31 Dec 2026)

Nothing was switched on and nothing was deployed. This note lists which jobs can move first and the
exact steps for the switch, plus three small fixes.

## Changes

- `apps/worker-rs/src/jobs/mod.rs`
  - Every finished sweep now logs `worker-rs: sweep <name> result <json>`. Before, only
    `{system}-sweeps-rs <name> <id> completed <n>ms` was logged. The TS worker's wide event
    already carries `result`, so the two can now be compared line by line.
  - `fx-rates` is in `names()`. TS runs it as a sweep on the shared queue (the `sweepList` in
    `apps/worker/src/index.ts`, plus one run added at boot). Without this fix,
    `RUST_WORKER_JOBS=fx-rates` would have moved it to `{system}-sweeps-rs`, `allow_list` would
    have dropped the name, and the job would answer `{unknown:1}`, so rates would stop updating.
  - Unit tests: the log line, and `allow_list` (trimming, unknown names dropped, fx-rates kept).
- `apps/worker-rs/tools/e2e.ts`: the test database is now dropped at the end of the script. Before,
  it was dropped before the heartbeat part. `worker-rs run` has checked RLS at start since 31 Dec,
  so the Rust heartbeat run exited at once and the e2e always failed on "heartbeat identical".

## How the handover works (already built)

`RUST_WORKER_JOBS` must be set on **both** workers. When the TS worker boots, `scheduleSweeps`
removes a listed sweep's scheduler from `{system}-sweeps` and adds it to `{system}-sweeps-rs`.
A run of that sweep still left on the old queue answers `{movedToRust:1}`. worker-rs runs only
the names on its own list; any other name answers `{unknown:1}`. If a name is taken off the TS
list, its next boot moves the sweep back: the scheduler is removed from the Rust queue and added
to the shared queue again. Nothing in the database prevents a double run. The queue move is the
only guard.

## First jobs: api-activity-prune, store-activity-prune, then automations-prune

- Each one is a daily delete of old rows only: API and MCP activity over 90 days, the activity log
  over 1 year, and automation step detail over 90 days / closed runs over 13 months.
- They make no outside calls and use no render step (the image has no node), and they need only
  DATABASE_URL.
- They work under the `app` login: stores are listed by the security-definer
  `stores_with_old_*` functions, and the delete runs per store with `app.store_id` set.

## Switch steps (owner's yes first; quiet hours)

1. worker-rs service: set `RUST_WORKER_JOBS=api-activity-prune,store-activity-prune` and save
   (this restarts the service). Its log should show
   `worker-rs: running sweeps {"api-activity-prune", "store-activity-prune"} from {system}-sweeps-rs`,
   in either order. Nothing runs yet, because the Rust queue is still empty.
2. Node worker service: set the same value and save. This restarts the worker. The worker also
   serves the payment and shipment webhooks, so they have a short gap, and gateways retry.
   Its log should show `sweeps run by the Rust worker` with both names.
3. Watch the worker-rs log for `{system}-sweeps-rs api-activity-prune <id> completed <n>ms`.
   Once this branch is released, it also shows `worker-rs: sweep api-activity-prune result {"deleted":N}`.
   There must be no `failed` line and no `unknown sweep` line. In the TS log, these two names stop
   showing up, apart from at most one `movedToRust` result.
4. Next day, if all is clean, add `automations-prune` the same way: worker-rs first, then the Node
   worker.

Compare on day one. Run this read-only query with the owner login; the app login only sees one
store. Every count must be 0 after the Rust run:

```sql
select
  (select count(*) from api_activity   where created_at < now() - interval '90 days')  as api_old,
  (select count(*) from store_activity where created_at < now() - interval '365 days') as activity_old;
```

The counts in the Rust `result` line should be about what the TS worker's wide events logged for
the same sweep on the days before (`queue=sweeps`, `name=api-activity-prune`, `result.deleted`).

Rollback:
1. Remove the names on the **Node worker first** and save. On boot it moves the schedulers back to
   the shared queue and takes them off the Rust queue.
2. Then clear `RUST_WORKER_JOBS` on worker-rs.

If only worker-rs is cleared, the sweeps sit on the Rust queue, answer `{unknown:1}` and do not run.
A double run can only happen if a TS run is already active at the moment of the restart. For these
deletes it does no harm.

## Tests (31 Dec)

- `cargo test`: `test result: ok. 112 passed; 0 failed`.
- Parity (`tools/parity/run.py`, local Docker copies of `commerce_test_core`, Rust under `app`):
  SAME for api-activity-prune (`{"deleted": 3}`), store-activity-prune (`{"deleted": 2}`),
  automations-prune (`{"stores": 1, "steps": 1, "runs": 2}`), pixels-prune and retention-prune.
- `tools/e2e.ts`: `e2e: all passed`. It covers the TS `scheduleSweeps` with exactly
  api-activity-prune + store-activity-prune on the Rust queue, the shared queue untouched, and the
  heartbeat.
- `apps/worker` `vitest run src/sweeps.test.ts`: 15 passed. This includes the move to Rust, moving
  back (a sweep that is not listed goes back to the shared queue), and `movedToRust`.
