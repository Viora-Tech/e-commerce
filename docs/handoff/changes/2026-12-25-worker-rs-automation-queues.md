# worker-rs: the automation trigger and step queues in Rust (off by default)

Branch `rust-move`. Nothing changes on the live shop until `automations-trigger` /
`automations-step` are added to `RUST_WORKER_JOBS` on both workers.

- `apps/worker-rs/src/jobs/automations/trigger.rs`: `{automations}-trigger` (`runTriggerJob`):
  outbox row → event → `startRuns` in full → step jobs. Alert rows (owner, gateway, contract)
  are emailed by TS through the render step (`automationAlert`).
- `apps/worker-rs/src/jobs/automations/step.rs` + `subject.rs`: `{automations}-step`
  (`runStepJob`): the interpreter, rule evaluator, subject loaders, merge tags, and the tag and
  order-note actions. Every other action, approvals, stores without the Automations app and
  Growth runs are handed to TS mid-run through the render step (`automationStep`).
- `apps/worker-rs/render/render.ts`: ops `automationStep` and `automationAlert` (the engine
  built as `createAutomationsWorker` builds it); `WRS_FREEZE_DATE=1` freezes the clock for the
  parity harness only.
- `apps/worker/src/automations.ts`: a queue named on `RUST_WORKER_JOBS` gets its TS Worker made
  with `autorun: false` (nothing changes when the variable is unset).
- `apps/worker-rs/src/main.rs`: `run` starts both workers when allowed, fair per store with
  `QUEUE_LIMITS`; `automation-jobs <trigger|step>` runs jobs from `WRS_CASE` for the harness.
- Parity: cases `automations-trigger` (15 outbox rows) and `automations-step` (14 runs), same
  as TS.
