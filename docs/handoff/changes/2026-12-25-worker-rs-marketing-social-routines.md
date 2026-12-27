# worker-rs: marketing-tick and social-routines (25 Dec)

Branch `rust-move` only. Nothing changes on the live shop: the TS worker keeps running both sweeps
until a sweep is named in `RUST_WORKER_JOBS`.

## marketing-tick (`apps/worker-rs/src/jobs/marketing/`)

- `mod.rs`: the tick. For each store from `stores_with_marketing_work()`, in its own transactions:
  due campaigns start (`startDueCampaigns`) and every sending campaign gets a `batch` job on
  `{marketing}-send` (job id `campaign-<id>`); the old automations enrol (`enrolDue`); their due
  runs go to TS.
- `segments.rs`: `campaignAudience` with `evaluateSegment`, `segmentExtras`, `customerSpentSql`,
  `normalisePhone`, `decryptCustomerPhone` and a JS `parseFloat`.
- `enrol.rs`: `enrolDue` (quiet checkouts, signed-in baskets, product views, lapsed customers,
  `parseAutomationSettings`, `legacyOwnsStore`).
- Handed to TS: `processDueRuns` (the old automations' emails and WhatsApp messages, personal
  codes, tracking links) through a new render step op `marketingRuns`
  (`apps/worker-rs/render/render.ts`). Rust calls it only for a store still on the old automations
  that has a run due. In the parity harness only (`WRS_FAKE_CHANNELS=1`) that op uses SES and
  WhatsApp on the loopback fake server.
- The campaign send worker (`{marketing}-send`) stays TS.

## social-routines (`apps/worker-rs/src/jobs/social_routines.rs`)

`runDueRoutines` whole: today's times in the store's zone (best-time slots, the window, random
minutes two hours apart, `zonedInstant` / `startOfLocalDay` with chrono-tz), posts already made
today, products picked (newest, random or from a collection; sold out, picture-less and recently
posted ones skipped), accounts (`automationAccounts` with the network blockers), the draft post with
its product link and targets waiting for a caption, the next run time. Then one `social:caption` app
job per new post. Captions and publishing stay TS. `WRS_RAND` stands in for `Math.random` in parity.

## Parity

`tools/parity/run.py` cases `marketing-tick` (stores MK on the old automations, MK2 on the engine:
12 campaigns with 5 segments, 9 old automations, quiet carts, views, lapsed customers, 5 runs, one
WhatsApp message on the fake Graph) and `social-routines` (SR about 06:00 in a whole-hour zone, SR2
in India time, SR3 without the app: 8 routines). Both SAME, jobs and requests too. TS side:
`tools/parity/ts-run.ts` (`marketingTickCase` with the fake channels, `socialRoutinesCase` with the
real `createSocialDueSweep`).

Not ported, on the owner's word: review-summaries (AI). Money jobs stay held.
