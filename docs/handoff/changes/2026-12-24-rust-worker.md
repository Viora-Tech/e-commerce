# Rust background worker (apps/worker-rs), off by default

- New crate `apps/worker-rs`: a Rust worker that speaks BullMQ on Dragonfly (BullMQ's own Lua
  scripts) and uses the same Postgres with RLS (`with_store`).
- 8 sweeps ported, each checked against TS on identical test databases (same rows, result, jobs,
  Redis keys and outgoing requests): api-activity-prune, store-activity-prune, automations-prune,
  pixels-prune, retention-prune, store-credit-expiry, media-video-backfill, indexnow.
- TS worker: a new env `RUST_WORKER_JOBS` (comma list) moves listed sweeps to the queue
  `{system}-sweeps-rs`. Unset (the default, and on live) means no change. Tests in
  `apps/worker/src/sweeps.test.ts`.
- Nothing deploys the Rust worker. Inventory, status and the email-render decision:
  `apps/worker-rs/docs/jobs.md`; plan and how to test: `apps/worker-rs/docs/plan.md`.
- Found while reading: the worker does not run migrations; the `migrate` service in
  `deploy/docker-compose.prod.yml` does.
