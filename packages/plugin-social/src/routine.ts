/** SOURCE OF TRUTH: the Social posting weekly routine — WHAT: on each chosen day, picks in-stock products with a picture that were not posted within `noRepeatDays` (newest, from a collection, or at random) and makes that day's posts at best times inside the window / WHY: a shop's feed keeps moving without anyone writing posts, and never repeats or advertises sold-out products */
import { collectionProduct, product, productMedia, type StoreTx } from '@commerce/db'
import { and, asc, desc, eq, isNull, lte, or, sql } from 'drizzle-orm'
import { type AutoPostDeps, automationPostsSince, createAutoPost, storeFacts } from './auto-post'
import { planRoutineDay, postsPerDayFor } from './automation-rules'
import { startOfLocalDay } from './best-time'
import { type SocialAutomationRow, socialAutomation } from './schema'
import { loadSocialState } from './settings'
import { type LoadedProduct, loadPostableProduct } from './stock'
import { unpostableReason } from './stock-rules'

/** Candidates read per product the routine needs; the rest are skipped as sold out. */
const CANDIDATES_PER_POST = 5
/** A routine with no days chosen looks again after this long. */
const IDLE_MS = 24 * 60 * 60_000

/** Products the routine may post, best first, `need` of them (fewer when the shop runs out). */
async function pickRoutineProducts(
  tx: StoreTx,
  routine: Pick<SocialAutomationRow, 'productSource' | 'collectionId' | 'noRepeatDays'>,
  need: number,
  now: Date,
): Promise<{ productId: string; product: LoadedProduct }[]> {
  if (need <= 0) return []
  const since = new Date(now.getTime() - routine.noRepeatDays * 24 * 60 * 60_000)
  const conditions = [
    eq(product.status, 'active'),
    sql`exists (select 1 from ${productMedia} pm where pm.product_id = ${product.id})`,
    sql`not exists (select 1 from social_post sp where sp.product_id = ${product.id}
      and sp.status not in ('cancelled', 'failed') and sp.created_at > ${since.toISOString()})`,
  ]
  if (routine.productSource === 'collection' && routine.collectionId) {
    conditions.push(
      sql`exists (select 1 from ${collectionProduct} cp where cp.product_id = ${product.id}
        and cp.collection_id = ${routine.collectionId})`,
    )
  }
  const order = routine.productSource === 'random' ? sql`random()` : desc(product.createdAt)
  const rows = await tx
    .select({ id: product.id })
    .from(product)
    .where(and(...conditions))
    .orderBy(order, asc(product.id))
    .limit(Math.max(10, need * CANDIDATES_PER_POST))
  const picked: { productId: string; product: LoadedProduct }[] = []
  for (const { id } of rows) {
    if (picked.length >= need) break
    const loaded = await loadPostableProduct(tx, id)
    if (loaded && !unpostableReason(loaded)) picked.push({ productId: id, product: loaded })
  }
  return picked
}

/**
 * Plan every due routine of this store: today's posts (when today is a chosen day, less any
 * it already made today) and the next run. Returns the new posts, whose captions the caller
 * queues (`caption` job).
 */
export async function runDueRoutines(
  deps: AutoPostDeps,
  now = new Date(),
  rand: () => number = Math.random,
): Promise<string[]> {
  return deps.inStore(async (tx) => {
    const { installed, settings } = await loadSocialState(tx, deps.storeId)
    if (!installed) return []
    const due = await tx
      .select()
      .from(socialAutomation)
      .where(
        and(
          eq(socialAutomation.kind, 'routine'),
          eq(socialAutomation.enabled, true),
          or(isNull(socialAutomation.nextRunAt), lte(socialAutomation.nextRunAt, now)),
        ),
      )
    if (!due.length) return []
    const { timeZone } = await storeFacts(tx, deps.storeId)
    const postIds: string[] = []
    for (const routine of due) {
      const plan = planRoutineDay(
        { ...routine, postsPerDay: postsPerDayFor('routine', routine.postsPerDay) },
        now,
        timeZone,
        rand,
      )
      const madeToday = await automationPostsSince(tx, routine.id, startOfLocalDay(now, timeZone))
      const times = plan.times.slice(0, Math.max(0, plan.times.length - madeToday))
      const products = await pickRoutineProducts(tx, routine, times.length, now)
      for (const [i, pick] of products.entries()) {
        const made = await createAutoPost(tx, deps.storeId, {
          automation: routine,
          product: pick.product,
          productId: pick.productId,
          scheduledAt: times[i] as Date,
          storefrontUrl: deps.storefrontUrl,
          settings,
        })
        if (made?.created) postIds.push(made.postId)
      }
      if (times.length > products.length) {
        deps.log?.(
          `Routine made ${products.length} of ${times.length} posts: no more products to post`,
        )
      }
      await tx
        .update(socialAutomation)
        .set({ nextRunAt: plan.nextRunAt ?? new Date(now.getTime() + IDLE_MS), updatedAt: now })
        .where(eq(socialAutomation.id, routine.id))
    }
    return postIds
  })
}
