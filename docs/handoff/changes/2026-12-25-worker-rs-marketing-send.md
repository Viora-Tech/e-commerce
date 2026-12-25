# worker-rs: campaign sends and the old automations' runs (25 Dec)

Branch `rust-move` only. Nothing changes on the live shop: TS keeps sending until
`RUST_WORKER_JOBS` names `marketing-send` (the queue) or `marketing-tick` (the sweep).

## Campaign send queue (`apps/worker-rs/src/jobs/marketing/send.rs`)

- A Rust queue worker for `{marketing}-send`, listed in `queue_jobs()` as `marketing-send`, fair
  per store with `QUEUE_LIMITS.marketingSend`. `apps/worker/src/marketing.ts` starts its send
  Worker paused when `RUST_WORKER_JOBS` names `marketing-send` (same switch as the automation
  queues; no effect while the variable is unset).
- One job = up to 10 `sendCampaignBatch` calls of 50 messages, each in its own store transaction:
  consent checked again (`unsubscribed`; no customer or no consent: `no_consent`), no channel
  (`failed`), the message built by the render step's new `marketingMessage` op (merge tags,
  blocks or the visual design, open pixel, tracked links with UTM tags, unsubscribe link and
  List-Unsubscribe headers, or the WhatsApp template body), sent from Rust (own or platform SES
  with the suppression list, WhatsApp Graph), the outcome row, the campaign finished `sent` or
  `failed`.
- Harness command: `worker-rs marketing-send-jobs` (`WRS_CASE` = job data list).

## The old automations' due runs (`apps/worker-rs/src/jobs/marketing/runs.rs`)

- `processDueRuns` now runs in Rust inside the marketing tick (it was handed to TS through the
  render step's `marketingRuns`, which is removed): conversion and unsubscribe stops, a basket
  already bought, conditions, waits, emails with the cart and personal single-use codes
  (`issuePersonalCode`), WhatsApp templates (the COD confirmation as transactional), recipient
  checks, suppressed addresses, the cart's nudged flag.
- The render step only reads and builds: `automationSteps` (zod steps), `automationFacts` (merge
  values, cart, order total), `marketingEmail`, `marketingWhatsapp`.

## Parity (`apps/worker-rs/tools/parity/`)

- New case `marketing-send` (stores MS, MS2): 9 jobs, 70 messages, 60 requests to the fake SES
  and WhatsApp, same rows and requests as TS.
- `marketing-tick` extended with store MK3 (13 runs): same as TS on 22 runs, their message rows,
  5 requests and the personal code. Run messages get app-made ids, so tokens
  and personal codes are compared by run and step (`mask_run_messages`), discounts joined to
  their message.
