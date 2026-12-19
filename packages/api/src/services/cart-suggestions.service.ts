/**
 * "Suggestions picked by AI" (Cart drawer & upsells): what the page shows, and starting a run. A
 * run is a bulk AI job like "Write with AI": queued for the worker, one product at a time,
 * admitted and metered against the store's credits. It is refused before it starts when AI is
 * off, the feature is off, or what is left this month would not cover it; and nothing it writes
 * reaches shoppers until the merchant approves it.
 */
import { aiModel } from '@commerce/ai'
import {
  type AiBulkQueue,
  CartSuggestionsRefused,
  cancelAiJob,
  cartUpsellInstalled,
  cartUpsellSettings,
  createSuggestionRun,
  drawerRows,
  latestSuggestionRun,
  loadAiSettings,
  neverSuggestList,
  parseCartDrawerConfig,
  type StoreContext,
  type SuggestionScope,
  sectionOn,
  suggestionCounts,
} from '@commerce/core'
import { cartSuggestionsEstimate, runAiJob } from '@commerce/core/ai-runtime'
import { type StoreTx, withStore } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { type AiCallContext, checkAiAvailable, refusal } from './ai/guard'

/** Whether the live cart uses these picks, and why not. */
async function cartUse(tx: StoreTx): Promise<'used' | 'manual' | 'off' | 'not_live'> {
  const { a } = await drawerRows(tx)
  const live = a?.live ? parseCartDrawerConfig(a.live) : null
  if (!live) return 'not_live'
  if (!sectionOn(live, 'upsells')) return 'off'
  return live.upsells.mode === 'manual' ? 'manual' : 'used'
}

/** Everything on the page but the lists: read again while a run is going, so it stays light. */
export async function suggestionsState(ctx: StoreContext) {
  const [settings, ai, never, run, counts, cart] = await Promise.all([
    cartUpsellSettings(ctx.tx, ctx.storeId),
    loadAiSettings(ctx),
    neverSuggestList(ctx.tx),
    latestSuggestionRun(ctx),
    suggestionCounts(ctx),
    cartUse(ctx.tx),
  ])
  return {
    ai: !aiModel('bulkWriter') ? 'ai_off' : ai.features.bulkWriter ? 'ready' : 'feature_off',
    switches: settings.suggestions,
    never,
    run,
    counts,
    cart,
    /** The moment these numbers are from: "Approve all" approves what was there then. */
    asOf: new Date(),
  } as const
}

/** The app's own refusals, in the words the merchant reads. */
export async function refusedAsPrecondition<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (err instanceof CartSuggestionsRefused) {
      throw new ORPCError('PRECONDITION_FAILED', {
        message: err.message,
        data: { reason: err.code },
      })
    }
    throw err
  }
}

/** The estimate's entry for a scope. */
const COST = { all: 'all', try: 'try', one: 'one', retry: 'retry' } as const

export async function startSuggestionRun(
  context: AiCallContext & { aiBulk?: AiBulkQueue | undefined },
  input: {
    scope: Exclude<SuggestionScope, 'new'>
    includeApproved: boolean
    productId?: string | undefined
  },
): Promise<{ id: string; total: number }> {
  const { storeId, userId } = context.scope
  if (!(await withStore(context.db, storeId, (tx) => cartUpsellInstalled(tx, storeId)))) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Cart drawer app first' })
  }
  await checkAiAvailable(context)
  const job = await refusedAsPrecondition(() =>
    withStore(context.db, storeId, async (tx) => {
      const ctx = { storeId, tx }
      if (!(await loadAiSettings(ctx)).features.bulkWriter) throw refusal({ reason: 'feature_off' })
      const estimate = await cartSuggestionsEstimate(ctx)
      const cost =
        estimate[input.scope === 'all' && input.includeApproved ? 'allAgain' : COST[input.scope]]
      if (!cost.fits) {
        throw new ORPCError('PRECONDITION_FAILED', {
          message: `This needs about ${cost.credits} AI credits and you have ${estimate.creditsLeft ?? 0} left this month. Buy more in Settings → AI, or try fewer products.`,
          data: { reason: 'quota' },
        })
      }
      return createSuggestionRun(ctx, { ...input, userId })
    }),
  )
  if (context.aiBulk) {
    // BullMQ refuses a custom id with one ':' in it, so the id is joined with '-'.
    await context.aiBulk
      .add(
        'run',
        { storeId, jobId: job.id },
        { jobId: `ai-bulk-${job.id}`, attempts: 2, removeOnComplete: true },
      )
      .catch(async (err: unknown) => {
        // Never leave a run "waiting to start" that no worker will pick up.
        await withStore(context.db, storeId, (tx) =>
          cancelAiJob({ storeId, tx }, job.id, 'cartSuggestions'),
        )
        throw err
      })
  } else {
    // No worker queue (tests): run it here, the same way the worker does.
    await runAiJob({ db: context.db, storeId, jobId: job.id })
  }
  return job
}
