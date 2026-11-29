import { enqueueAppJob, installedApps, storefrontOriginFor } from '@commerce/core'
import {
  type Db,
  type StoreTx,
  storesWithDueSocialPosts,
  storesWithDueSocialRoutines,
  withStore,
} from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import {
  claimDueTargets,
  publishDedupeKey,
  runDueRoutines,
  SOCIAL_ID,
  SOCIAL_JOBS,
} from '@commerce/plugin-social/server'
import { createAppJobQueue, type IORedis } from '@commerce/queue'

/** Posts go out within a minute of their time. */
export const SOCIAL_DUE_EVERY_MS = 60_000
/** Weekly routines plan their day's posts within this long of waking (just after local midnight). */
export const SOCIAL_ROUTINES_EVERY_MS = 15 * 60_000

/**
 * Social posting app: one repeat job finds the stores with targets due (a SECURITY DEFINER
 * function, ids only) and, where the app is still installed, claims them in the store's own
 * transaction (`claimDueTargets`, SKIP LOCKED, so two workers never take the same one) and
 * queues one `publish` app job per target, deduped by target. The app jobs worker's per-store
 * fair processor keeps one store's posts from starving the others. One store failing is logged
 * and skipped; its claimed targets are picked up again after 15 minutes.
 */
export function createSocialDueSweep(
  connection: IORedis,
  db: Db,
  opts: { settingsSecret: string; storefrontUrl: string },
) {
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

  /**
   * Weekly routines: for each store with one due (SECURITY DEFINER, ids only), plan today's
   * posts in the store's transaction (`runDueRoutines`) and queue one `caption` app job per new
   * post; the caption job releases it for the minute sweep above.
   */
  const runRoutines = async () => {
    const storeIds = await storesWithDueSocialRoutines(db)
    let planned = 0
    for (const storeId of storeIds) {
      try {
        if (!(await installedApps(db, storeId)).includes(SOCIAL_ID)) continue
        const inStore = <T>(fn: (tx: StoreTx) => Promise<T>) => withStore(db, storeId, fn)
        const storefrontUrl = await inStore((tx) =>
          storefrontOriginFor(tx, storeId, opts.storefrontUrl),
        )
        const postIds = await runDueRoutines({
          storeId,
          inStore,
          settingsSecret: opts.settingsSecret,
          storefrontUrl,
          log: (message) => logger.info(message, { storeId }),
        })
        for (const postId of postIds) {
          await enqueueAppJob(
            appJobs,
            { storeId, pluginId: SOCIAL_ID, name: SOCIAL_JOBS.caption, data: { postId } },
            `caption:${postId}`,
          )
        }
        planned += postIds.length
      } catch (err) {
        logger.warn('social routine not planned', { storeId, error: err })
      }
    }
    if (planned) logger.info('social routine posts planned', { planned })
    return { stores: storeIds.length, planned }
  }
  return { run, runRoutines, appJobs }
}
