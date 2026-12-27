# worker-rs: automations-tick and seo-weekly-email (25 Dec 2026, branch rust-move)

- `apps/worker-rs/src/jobs/automations/`: the automations tick. Per store with work: approvals
  past their time are declined, scheduled workflows fire (next time in IST), Growth's sweeps start
  runs (abandoned checkout and cart, browse abandonment, lapsed customers), lost runs get a fresh
  time and every due run's step job goes on `{automations}-step`. Run start keeps the TS rules:
  the workflow definition check (`definition.rs`), dedupe, the 50-runs-an-hour breaker that
  switches a workflow off, the store's plan (a 14-day Growth trial when missing) and the monthly
  run allowance with the 80% / 100% owner alerts.
- `apps/worker-rs/src/jobs/seo_weekly.rs`: the Monday SEO email. Search Console rows, the SEO
  item checks, opportunity scores, the week's snapshot claim, pages that moved, the top three
  suggestions and the owners' email.
- Parity (`tools/parity/run.py automations-tick seo-weekly-email`): both the same as TS; the
  full run stays 110 of 110 the same, 112 with the two new cases. TS's clock is frozen at
  `WRS_NOW` for the tick case so both sides start the same runs.
- Still off by default (`RUST_WORKER_JOBS`); nothing deployed. The step and trigger queues stay
  on TS.
