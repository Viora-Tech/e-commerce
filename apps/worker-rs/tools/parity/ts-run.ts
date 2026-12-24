/**
 * Runs one TS sweep exactly as apps/worker builds it, against DATABASE_URL (a parity copy of the
 * test database), and prints its result as JSON. Driven by tools/parity/run.py.
 *   DATABASE_URL=postgres://app:app@localhost:5432/commerce_test_wrs_ts bun ts-run.ts <sweep>
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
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
  'media-video-backfill': async () => {
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const { Queue } = require('bullmq') as typeof import('bullmq')
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const prefix = process.env.BULL_PREFIX ?? ''
    if (!prefix.startsWith('wrs')) throw new Error('test prefix only')
    const connection = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null })
    const queue = new Queue('{media}-video', { connection, prefix })
    const { createVideoBackfill } = await import('../../../worker/src/media-video.ts')
    const out = await createVideoBackfill(db, queue as never).run()
    await queue.close()
    connection.disconnect()
    return out
  },
  indexnow: async () => {
    const require = createRequire(join(import.meta.dir, '../../../../packages/queue/package.json'))
    const IORedis = require('ioredis') as typeof import('ioredis').default
    const fake = process.env.FAKE_HTTP
    if (!fake) throw new Error('FAKE_HTTP required: never the real IndexNow')
    const redis = new IORedis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379')
    // The real address goes in the query, so the fake server records where it would have gone.
    const fetchImpl = ((url: string, init?: RequestInit) =>
      fetch(`${fake}?u=${url}`, init)) as unknown as typeof fetch
    const { createIndexNowSweep } = await import('../../../worker/src/indexnow.ts')
    const out = await createIndexNowSweep(db, redis as never, fetchImpl).run()
    redis.disconnect()
    return out
  },
  'retention-prune': async () =>
    (await import('../../../worker/src/retention.ts')).createRetentionPrune(db).run(),
}

const run = sweeps[name ?? '']
if (!run) throw new Error(`no TS runner for ${name}`)
const out = await run()
console.log(JSON.stringify(out))
await db.$client.end()
process.exit(0)
