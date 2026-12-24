# Rust background worker (apps/worker-rs), off by default

- New crate `apps/worker-rs`: a Rust worker that speaks BullMQ on Dragonfly (BullMQ's own Lua
  scripts) and uses the same Postgres with RLS (`with_store`).
- 12 sweeps ported, each checked against TS on identical test databases (same rows, result, jobs,
  Redis keys and outgoing requests): api-activity-prune, store-activity-prune, automations-prune,
  pixels-prune, retention-prune, store-credit-expiry, media-video-backfill, indexnow,
  search-console-sweep, social-due-posts, affiliate-commissions, emails-stopped. Plus the heartbeat
  queue (`heartbeat` in `RUST_WORKER_JOBS` makes the TS heartbeat worker not consume).
- Messages: `apps/worker-rs/render/render.ts` (TS render step, React Email with store brand/design)
  and Rust delivery on the platform SES sender (SigV4 in Rust), a store's own SES and WhatsApp
  (secrets decrypted in Rust); 14 delivery cases same as TS byte for byte.
- Later the same night: review-requests and home-cards sweeps (14 sweeps in all), and order
  messages (`deliverNotification` + `buildTemplateData`, `worker-rs notify`, 14 cases same).
  The notifications queue itself still runs on TS. Branch: `rust-move` (never dev/main).
- Tests: `apps/worker-rs/tools/e2e.ts` (scheduler → Rust run), stalled-job cases in the queue harness.
- TS worker: a new env `RUST_WORKER_JOBS` (comma list) moves listed sweeps to the queue
  `{system}-sweeps-rs`. Unset (the default, and on live) means no change. Tests in
  `apps/worker/src/sweeps.test.ts`.
- Nothing deploys the Rust worker. Inventory, status and the email-render decision:
  `apps/worker-rs/docs/jobs.md`; plan and how to test: `apps/worker-rs/docs/plan.md`.
- Found while reading: the worker does not run migrations; the `migrate` service in
  `deploy/docker-compose.prod.yml` does.
