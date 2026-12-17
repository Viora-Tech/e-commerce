import { type AiBulkQueue, cancelAiJob, cartUpsellInstalled } from '@commerce/core'
import { startNewProductRun } from '@commerce/core/ai-runtime'
import { type Db, storesWithCartSuggestions, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'

/** A product added to the shop has its cart suggestions waiting for approval within about this long. */
export const CART_SUGGESTIONS_EVERY_MS = 15 * 60_000

/**
 * "Pick for new products too" (Cart drawer & upsells → Suggestions): for stores that have had AI
 * pick for their whole catalogue once and still have the app, starts a run for the products
 * added since, on the same queue as every bulk AI run. The picks wait for the merchant's
 * approval. One store failing is logged and skipped.
 */
export function createCartSuggestionSweep(db: Db, queue: AiBulkQueue) {
  const run = async () => {
    const storeIds = await storesWithCartSuggestions(db)
    let started = 0
    for (const storeId of storeIds) {
      try {
        const job = await withStore(db, storeId, async (tx) =>
          (await cartUpsellInstalled(tx, storeId)) ? startNewProductRun({ storeId, tx }) : null,
        )
        if (!job) continue
        await queue
          .add(
            'run',
            { storeId, jobId: job.id },
            { jobId: `ai-bulk-${job.id}`, attempts: 2, removeOnComplete: true },
          )
          .catch(async (err: unknown) => {
            // Never leave a run "waiting to start" that no worker will pick up.
            await withStore(db, storeId, (tx) =>
              cancelAiJob({ storeId, tx }, job.id, 'cartSuggestions'),
            )
            throw err
          })
        started += 1
      } catch (err) {
        logger.warn('cart suggestions sweep failed', { storeId, error: err })
      }
    }
    return { stores: storeIds.length, started }
  }
  return { run }
}
