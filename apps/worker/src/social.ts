import { enqueueAppJob, installedApps } from '@commerce/core'
import { type Db, storesWithDueSocialPosts, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import {
  claimDueTargets,
  publishDedupeKey,
  SOCIAL_ID,
  SOCIAL_JOBS,
} from '@commerce/plugin-social/server'
import { createAppJobQueue, type IORedis } from '@commerce/queue'

/** Posts go out within a minute of their time. */
export const SOCIAL_DUE_EVERY_MS = 60_000

/**
 * Social posting app: one repeat job finds the stores with targets due (a SECURITY DEFINER
 * function, ids only) and, where the app is still installed, claims them in the store's own
 * transaction (`claimDueTargets`, SKIP LOCKED, so two workers never take the same one) and
 * queues one `publish` app job per target, deduped by target. The app jobs worker's per-store
 * fair processor keeps one store's posts from starving the others. One store failing is logged
 * and skipped; its claimed targets are picked up again after 15 minutes.
 */
export function createSocialDueSweep(connection: IORedis, db: Db) {
  const appJobs = createAppJobQueue(connection)
  const run = async () => {
    const storeIds = await storesWithDueSocialPosts(db)
    let queued = 0
    for (const storeId of storeIds) {
      try {
        if (!(await installedApps(db, storeId)).includes(SOCIAL_ID)) continue
        const targetIds = await withStore(db, storeId, (tx) => claimDueTargets(tx))
        for (const targetId of targetIds) {
          await enqueueAppJob(
            appJobs,
            { storeId, pluginId: SOCIAL_ID, name: SOCIAL_JOBS.publish, data: { targetId } },
            publishDedupeKey(targetId),
          )
          queued += 1
        }
      } catch (err) {
        logger.warn('social posts not queued', { storeId, error: err })
      }
    }
    if (queued) logger.info('social posts queued', { queued })
    return { stores: storeIds.length, queued }
  }
  return { run, appJobs }
}
