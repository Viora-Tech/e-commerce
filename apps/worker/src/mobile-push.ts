/** SOURCE OF TRUTH: merchant app push sender — WHAT: the worker that sends the merchant app's new-order pushes through Expo's push API / WHY: the outbox relay queues one job per new order, `deliverMobilePushJob` picks the phones and talks to Expo; Expo needs no key by default, so this queue always runs */
import { deliverMobilePushJob, MOBILE_PUSH_QUEUE, type MobilePushJob } from '@commerce/core'
import type { Db } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { type IORedis, KEEP_FINISHED, Queue, Worker } from '@commerce/queue'
import { rustWorkerJobs } from './sweeps'

/** The app push worker and the queue the outbox relay adds to. */
export function createMobilePushWorker(connection: IORedis, db: Db) {
  const queue = new Queue<MobilePushJob>(MOBILE_PUSH_QUEUE, { connection })
  const worker = new Worker<MobilePushJob>(
    MOBILE_PUSH_QUEUE,
    async (job) => {
      const r = await deliverMobilePushJob(db, job.data, {
        fetch,
        log: (message, meta) => logger.warn(message, { area: 'mobile-push', ...meta }),
      })
      if (r.sent + r.failed + r.gone > 0) {
        logger.info('mobile push sent', { area: 'mobile-push', storeId: job.data.storeId, ...r })
      }
      return r
    },
    {
      connection,
      concurrency: 4,
      // worker-rs takes the queue over when RUST_WORKER_JOBS names `mobile-push`.
      autorun: !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('mobile-push'),
      ...KEEP_FINISHED,
    },
  )
  return { queue, worker }
}
