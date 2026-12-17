/** SOURCE OF TRUTH: "Pick suggestions" runs — WHAT: which products a run picks for (everything, a try of five, one, the ones left over, new ones), creating it on the shared bulk AI job tables, and its progress / WHY: the API, the worker's new-products sweep and the estimate agree on the same list, and one run at a time is kept by the database */
import { type AiJobStatus, aiJob, aiJobItem, cartSuggestion, product } from '@commerce/db'
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { suggestible } from './suggestion-facts'

export type SuggestionScope = 'all' | 'try' | 'one' | 'retry' | 'new'

/** "Try on 5 products first". */
const TRY_PRODUCTS = 5
/** Most new products one sweep picks for; the next sweep takes the rest. */
const NEW_PER_RUN = 50
/** A product added a moment ago may still be missing half its page. */
const NEW_SETTLE_MS = 15 * 60_000
const INSERT_CHUNK = 2_000

export type CartSuggestionRunOptions = {
  scope: SuggestionScope
  /** Pick again for products whose picks were approved or changed by hand. */
  includeApproved: boolean
}

/** What a finished item keeps: the tokens it used, and what was expected, for the next estimate. */
export type MeasuredTokens = { inputTokens: number; outputTokens: number; expectedInput: number }

/** Refused for a reason the merchant can read. */
export class CartSuggestionsRefused extends CommerceError {
  constructor(reason: 'running' | 'nothing' | 'picks', message: string) {
    super(`CART_SUGGESTIONS_${reason.toUpperCase()}`, message)
  }
}

/** Approved or changed by hand: left alone unless the merchant says otherwise. */
const kept = or(isNotNull(cartSuggestion.live), eq(cartSuggestion.edited, true))

const mine = eq(aiJob.kind, 'cartSuggestions')

type Target = { scope: SuggestionScope; includeApproved?: boolean; productId?: string | undefined }

/** The products a run would pick for, in the order it would take them. */
export async function suggestionTargets(ctx: StoreContext, target: Target): Promise<string[]> {
  const { tx } = ctx
  if (target.scope === 'one') {
    if (!target.productId) return []
    const rows = await tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, target.productId), suggestible))
    return rows.map((r) => r.id)
  }
  if (target.scope === 'retry') return leftOver(ctx)
  const open = target.includeApproved ? undefined : or(isNull(cartSuggestion.id), sql`not ${kept}`)
  const isNew = and(
    isNull(cartSuggestion.id),
    lt(product.createdAt, new Date(Date.now() - NEW_SETTLE_MS)),
    // Once only: a product a run could not finish is the merchant's to retry, never the sweep's.
    sql`not exists (select 1 from ${aiJobItem} i join ${aiJob} j on j.id = i.job_id
      where i.product_id = ${product.id} and j.kind = 'cartSuggestions')`,
  )
  const base = tx
    .select({ id: product.id })
    .from(product)
    .leftJoin(cartSuggestion, eq(cartSuggestion.productId, product.id))
    .where(and(suggestible, target.scope === 'new' ? isNew : open))
  const rows =
    target.scope === 'try'
      ? // Not picked for yet first, then a fixed shuffle: five of one brand would prove little.
        await base
          .orderBy(sql`${cartSuggestion.id} is not null`, sql`md5(${product.id}::text)`)
          .limit(TRY_PRODUCTS)
      : target.scope === 'new'
        ? await base.orderBy(asc(product.createdAt)).limit(NEW_PER_RUN)
        : await base.orderBy(desc(product.createdAt), desc(product.id))
  return rows.map((r) => r.id)
}

/**
 * Products whose latest pick failed, or that a run was stopped before. Not the last run's alone:
 * a stopped run of 200 is still unfinished after a try of five.
 */
async function leftOver(ctx: StoreContext): Promise<string[]> {
  const latest = ctx.tx
    .selectDistinctOn([aiJobItem.productId], {
      productId: aiJobItem.productId,
      status: aiJobItem.status,
      position: aiJobItem.position,
    })
    .from(aiJobItem)
    .innerJoin(aiJob, eq(aiJob.id, aiJobItem.jobId))
    .where(mine)
    .orderBy(aiJobItem.productId, desc(aiJob.createdAt))
    .as('latest')
  const rows = await ctx.tx
    .select({ id: product.id })
    .from(latest)
    .innerJoin(product, eq(product.id, latest.productId))
    .leftJoin(cartSuggestion, eq(cartSuggestion.productId, product.id))
    .where(
      and(
        inArray(latest.status, ['failed', 'skipped']),
        suggestible,
        or(isNull(cartSuggestion.id), sql`not ${kept}`),
      ),
    )
    .orderBy(asc(latest.position))
  return rows.map((r) => r.id)
}

/** How many products a full run leaves alone because their picks were approved or changed. */
export async function keptSuggestionCount(ctx: StoreContext): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(cartSuggestion)
    .innerJoin(product, eq(product.id, cartSuggestion.productId))
    .where(and(kept, suggestible))
  return row?.n ?? 0
}

/** Creates a queued run. Refuses when one is already going or there is nothing to pick for. */
export async function createSuggestionRun(
  ctx: StoreContext,
  input: Target & { userId: string },
): Promise<{ id: string; total: number }> {
  const ids = await suggestionTargets(ctx, input)
  if (!ids.length) {
    throw new CartSuggestionsRefused('nothing', 'There is no product left to pick for.')
  }
  const options: CartSuggestionRunOptions = {
    scope: input.scope,
    // Picking again for one product is the merchant asking for exactly that.
    includeApproved: input.scope === 'one' || input.includeApproved === true,
  }
  // `ai_job_cart_suggestions_live` allows one run at a time, however fast two clicks are.
  const [job] = await ctx.tx
    .insert(aiJob)
    .values({
      storeId: ctx.storeId,
      userId: input.userId,
      kind: 'cartSuggestions',
      options,
      total: ids.length,
    })
    .onConflictDoNothing()
    .returning({ id: aiJob.id })
  if (!job) {
    throw new CartSuggestionsRefused('running', 'AI is already picking. Wait for it or stop it.')
  }
  for (let i = 0; i < ids.length; i += INSERT_CHUNK) {
    await ctx.tx.insert(aiJobItem).values(
      ids.slice(i, i + INSERT_CHUNK).map((productId, n) => ({
        storeId: ctx.storeId,
        jobId: job.id,
        productId,
        position: i + n,
      })),
    )
  }
  return { id: job.id, total: ids.length }
}

export type SuggestionRunView = {
  id: string
  scope: SuggestionScope
  status: AiJobStatus
  total: number
  done: number
  failed: number
  /** Products a retry would pick for: failed, or not reached before it was stopped. */
  left: number
  error: string | null
  finishedAt: Date | null
}

/** The store's latest run, or null before the first. */
export async function latestSuggestionRun(ctx: StoreContext): Promise<SuggestionRunView | null> {
  const [job] = await ctx.tx
    .select()
    .from(aiJob)
    .where(mine)
    .orderBy(desc(aiJob.createdAt))
    .limit(1)
  if (!job) return null
  const live = job.status === 'queued' || job.status === 'running'
  return {
    id: job.id,
    scope: (job.options as CartSuggestionRunOptions).scope,
    status: job.status,
    total: job.total,
    done: job.done,
    failed: job.failed,
    left: live ? 0 : (await leftOver(ctx)).length,
    error: job.error,
    finishedAt: job.finishedAt,
  }
}

/** Token counts of the latest finished products, for the estimate. */
export async function measuredSuggestionTokens(
  ctx: StoreContext,
  limit = 100,
): Promise<MeasuredTokens[]> {
  const rows = await ctx.tx
    .select({ used: aiJobItem.suggestion })
    .from(aiJobItem)
    .innerJoin(aiJob, eq(aiJob.id, aiJobItem.jobId))
    .where(and(mine, eq(aiJobItem.status, 'ready')))
    .orderBy(desc(aiJobItem.updatedAt))
    .limit(limit)
  return rows.flatMap(({ used }) => {
    const m = used as Partial<MeasuredTokens> | null
    return m?.inputTokens && m.outputTokens && m.expectedInput ? [m as MeasuredTokens] : []
  })
}
