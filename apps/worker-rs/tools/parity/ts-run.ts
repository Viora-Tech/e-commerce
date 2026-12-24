/**
 * Runs one TS sweep exactly as apps/worker builds it, against DATABASE_URL (a parity copy of the
 * test database), and prints its result as JSON. Driven by tools/parity/run.py.
 *   DATABASE_URL=postgres://app:app@localhost:5432/commerce_test_wrs_ts bun ts-run.ts <sweep>
 */
import { createDb } from '../../../../packages/db/src/index.ts'

const name = process.argv[2]
const url = process.env.DATABASE_URL
if (!url?.includes('commerce_test_wrs')) throw new Error('parity copies only (commerce_test_wrs_*)')
const db = createDb(url, { max: 2 })

const sweeps: Record<string, () => Promise<unknown>> = {
  'api-activity-prune': async () =>
    (await import('../../../worker/src/api-activity.ts')).createApiActivityPrune(db).run(),
  'store-activity-prune': async () =>
    (await import('../../../worker/src/store-activity.ts')).createStoreActivityPrune(db).run(),
  'automations-prune': async () =>
    (await import('../../../worker/src/automations-prune.ts')).createAutomationsPrune(db).run(),
  // createPixelsWorker needs Redis queues; its `prune` is exactly this call.
  'pixels-prune': async () =>
    (await import('../../../../packages/core/src/pixels/prune.ts')).runPixelPruneJob(db, new Date(), (m) =>
      console.error(m),
    ),
  'store-credit-expiry': async () =>
    (await import('../../../worker/src/store-credit-expiry.ts')).createStoreCreditExpiry(db).run(),
  'retention-prune': async () =>
    (await import('../../../worker/src/retention.ts')).createRetentionPrune(db).run(),
}

const run = sweeps[name ?? '']
if (!run) throw new Error(`no TS runner for ${name}`)
const out = await run()
console.log(JSON.stringify(out))
await db.$client.end()
process.exit(0)
