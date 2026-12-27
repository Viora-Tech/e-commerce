/**
 * The per-store fairness limits worker-rs copies from TS, printed as JSON
 * (src/bull/queue_limits.json): `QUEUE_LIMITS` from packages/queue (each queue's worker
 * concurrency and per-store cap).
 *
 * Run from the repo root: bun apps/worker-rs/tools/queue-limits.ts > apps/worker-rs/src/bull/queue_limits.json
 * The parity harness case `queue-limits` checks the file is still what this prints.
 */
import { QUEUE_LIMITS } from '../../../packages/queue/src/index.ts'

console.log(JSON.stringify(QUEUE_LIMITS, null, 2))
