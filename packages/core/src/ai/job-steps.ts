/** SOURCE OF TRUTH: the steps every bulk AI run shares — WHAT takes the next item, records its result, keeps the progress counts and stops a run with a reason / WHY "Write with AI" and the cart's "Suggestions picked by AI" work through `ai_job` the same way, each step in its own short transaction */
import { type AiJobKind, aiJob, aiJobItem, type Db, withStore } from '@commerce/db'
import { and, asc, eq } from 'drizzle-orm'
import { refreshAiJobCounts } from './jobs'

export type RunAiJobOptions = {
  db: Db
  storeId: string
  jobId: string
  /** Decrypts the store's storage settings to read photos; read from the env when omitted. */
  settingsSecret?: string | undefined
  signal?: AbortSignal | undefined
}

/** Which kind of run a job is; undefined when this store has no such job. */
export async function jobKind(opts: RunAiJobOptions): Promise<AiJobKind | undefined> {
  return withStore(opts.db, opts.storeId, async (tx) => {
    const [job] = await tx.select({ kind: aiJob.kind }).from(aiJob).where(eq(aiJob.id, opts.jobId))
    return job?.kind
  })
}

/** Fails what is left of a run with one reason (AI off, switched off, out of allowance). */
export async function stopRun(opts: RunAiJobOptions, error: string): Promise<void> {
  await withStore(opts.db, opts.storeId, async (tx) => {
    await tx
      .update(aiJobItem)
      .set({ status: 'failed', error, updatedAt: new Date() })
      .where(and(eq(aiJobItem.jobId, opts.jobId), eq(aiJobItem.status, 'pending')))
    await refreshAiJobCounts({ storeId: opts.storeId, tx }, opts.jobId)
    await tx
      .update(aiJob)
      .set({
        status: 'failed',
        error,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(aiJob.id, opts.jobId))
  })
}

/** Takes the next pending item, or null when the run is finished or was cancelled. */
export async function claimNext(opts: RunAiJobOptions) {
  return withStore(opts.db, opts.storeId, async (tx) => {
    const [job] = await tx.select().from(aiJob).where(eq(aiJob.id, opts.jobId))
    if (!job || job.status === 'cancelled' || job.status === 'done' || job.status === 'failed') {
      return null
    }
    const [item] = await tx
      .select({ id: aiJobItem.id, productId: aiJobItem.productId })
      .from(aiJobItem)
      .where(and(eq(aiJobItem.jobId, opts.jobId), eq(aiJobItem.status, 'pending')))
      .orderBy(asc(aiJobItem.position))
      .limit(1)
    if (!item) {
      await refreshAiJobCounts({ storeId: opts.storeId, tx }, opts.jobId)
      await tx
        .update(aiJob)
        .set({ status: 'done', finishedAt: new Date(), updatedAt: new Date() })
        .where(eq(aiJob.id, opts.jobId))
      return null
    }
    if (job.status === 'queued') {
      await tx
        .update(aiJob)
        .set({ status: 'running', startedAt: new Date(), updatedAt: new Date() })
        .where(eq(aiJob.id, opts.jobId))
    }
    await tx
      .update(aiJobItem)
      .set({ status: 'running', updatedAt: new Date() })
      .where(eq(aiJobItem.id, item.id))
    return { item, options: job.options, userId: job.userId }
  })
}

export async function finishItem(
  opts: RunAiJobOptions,
  itemId: string,
  outcome: { suggestion: unknown } | { error: string },
): Promise<void> {
  await withStore(opts.db, opts.storeId, async (tx) => {
    await tx
      .update(aiJobItem)
      .set(
        'error' in outcome
          ? { status: 'failed', error: outcome.error, updatedAt: new Date() }
          : { status: 'ready', suggestion: outcome.suggestion, error: null, updatedAt: new Date() },
      )
      .where(eq(aiJobItem.id, itemId))
    await refreshAiJobCounts({ storeId: opts.storeId, tx }, opts.jobId)
  })
}
