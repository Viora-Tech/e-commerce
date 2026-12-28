import {
  type ChannelDeps,
  type ChannelSyncJob,
  channelApps,
  type MetaAdsDeps,
  metaAdsApp,
  syncChannelProvider,
  syncMetaAds,
} from '@commerce/core'
import { type Db, storesWithChannelConnections, storesWithMetaAds } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { CHANNEL_SYNC_QUEUE, type IORedis, KEEP_FINISHED, Queue, Worker } from '@commerce/queue'
import { rustWorkerJobs } from './sweeps'

export { CHANNEL_SYNC_EVERY_MS, META_ADS_SYNC_EVERY_MS } from '@commerce/core'

const PROVIDERS = ['meta', 'google', 'openai'] as const

/**
 * Sales channels: a sweep every few hours queues one sync per store and platform, and the admin
 * queues one after Connect and on "Sync now". Each sync sends only what changed and moves the
 * channels on that platform through syncing → connected (or error / expired).
 */
export function createChannelSync(
  connection: IORedis,
  db: Db,
  opts: { settingsSecret: string; adminUrl: string; storefrontUrl: string },
) {
  const queue = new Queue<ChannelSyncJob>(CHANNEL_SYNC_QUEUE, { connection })
  const deps: ChannelDeps = {
    fetch,
    secret: opts.settingsSecret,
    ...channelApps(process.env),
    adminUrl: opts.adminUrl,
    storefrontUrl: opts.storefrontUrl,
  }
  // Ads results reads Meta with `ads_read` only (GET); it never writes to an ad account.
  const adsDeps: MetaAdsDeps = {
    fetch,
    secret: opts.settingsSecret,
    adminUrl: opts.adminUrl,
    app: metaAdsApp(process.env),
  }
  const worker = new Worker<ChannelSyncJob>(
    CHANNEL_SYNC_QUEUE,
    async (job) => {
      if ('sweep' in job.data) {
        const stores = await storesWithChannelConnections(db)
        for (const storeId of stores)
          for (const provider of PROVIDERS)
            await queue.add(
              'sync',
              { storeId, provider },
              {
                // BullMQ ignores an add while a job with this id exists, so a failed one must
                // go too: kept, it blocks every later sweep of this platform for 14 days.
                jobId: `channel-sweep:${storeId}:${provider}`,
                removeOnComplete: true,
                removeOnFail: true,
              },
            )
        return { stores: stores.length }
      }
      if ('metaAdsSweep' in job.data) {
        const stores = await storesWithMetaAds(db)
        for (const storeId of stores)
          await queue.add(
            'meta-ads',
            { storeId, metaAds: true },
            {
              jobId: `meta-ads-sweep:${storeId}:daily`,
              removeOnComplete: true,
              removeOnFail: true,
            },
          )
        return { stores: stores.length }
      }
      if ('metaAds' in job.data) {
        const r = await syncMetaAds(db, job.data.storeId, adsDeps)
        if (r.state !== 'skipped')
          logger.info('meta ads synced', { area: 'meta-ads', storeId: job.data.storeId, ...r })
        return r
      }
      const r = await syncChannelProvider(db, job.data.storeId, job.data.provider, deps)
      if (r.state !== 'skipped')
        logger.info('channel synced', {
          area: 'sales-channels',
          storeId: job.data.storeId,
          provider: job.data.provider,
          ...r,
        })
      return r
    },
    {
      connection,
      concurrency: 2,
      // worker-rs takes the queue over when RUST_WORKER_JOBS names `channel-sync` (the schedulers stay here).
      autorun: !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('channel-sync'),
      ...KEEP_FINISHED,
    },
  )
  return { queue, worker }
}
