/** SOURCE OF TRUTH: which discount codes the Inbox AI may share — WHAT: `inboxAiDiscounts` (the ACTIVE DISCOUNTS block for the staff reply drafts and the shopper chat's AI agent: codes any shopper may use now, with their terms) and `staleCodesNamed` (codes a text names that are NOT shareable now) / WHY: neither AI read the Discounts app, so a shopper asking for a code got whatever an old team reply or a policy page said (a code from November) and never the current sale (owner, 1 Jan 2027: HOLIDAY). apps/api-rs/src/procs/inbox_ai.rs runs the same SQL. */
import { type InboxAiDiscount, namesCode } from '@commerce/ai'
import { collection, discount, product, type StoreTx } from '@commerce/db'
import { and, desc, eq, inArray, isNotNull, type SQL, sql } from 'drizzle-orm'

/** Codes the prompt lists, newest first; a store rarely runs more public codes at once. */
export const AI_DISCOUNTS_MAX = 10
/** Product or collection names shown per code. */
const TARGETS_SHOWN = 5
/** India is UTC+5:30 all year. */
const IST_MS = 19_800_000

/**
 * A code any shopper may use now: on, a code, inside its dates, not owned by an app (Cart drawer
 * rewards, Quantity breaks), open to every shopper (or every first-time one), not a one-off code
 * (usage limit 1: loyalty rewards, year-recap thanks, personal welcome codes, a code made for one
 * person) and not used up, and not an affiliate's own code (the Affiliates app names them
 * "Affiliate: <name>"; sharing one would credit that affiliate).
 */
export function publicDiscountWhere(now: Date): SQL {
  const at = now.toISOString()
  return sql`(${discount.kind} = 'code' and ${discount.code} is not null and ${discount.code} <> ''
    and ${discount.status} = 'active' and ${discount.managedBy} is null
    and ${discount.customerEligibility} in ('all', 'first_time')
    and (${discount.usageLimit} is null or (${discount.usageLimit} > 1 and ${discount.usedCount} < ${discount.usageLimit}))
    and (${discount.startsAt} is null or ${discount.startsAt} <= ${at}::timestamptz)
    and (${discount.endsAt} is null or ${discount.endsAt} > ${at}::timestamptz)
    and ${discount.title} not like 'Affiliate:%')`
}

/** The last India day a code works (`endsAt` is the first moment it no longer does). */
export function lastIndiaDay(endsAt: Date): string {
  return new Date(endsAt.getTime() - 1 + IST_MS).toISOString().slice(0, 10)
}

async function targetTitles(
  tx: StoreTx,
  productIds: string[],
  collectionIds: string[],
): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const pids = [...new Set(productIds)].filter((id) => uuid.test(id))
  const cids = [...new Set(collectionIds)].filter((id) => uuid.test(id))
  if (pids.length > 0) {
    const rows = await tx
      .select({ id: product.id, title: product.title })
      .from(product)
      .where(and(inArray(product.id, pids), eq(product.status, 'active')))
    for (const r of rows) titles.set(r.id, r.title)
  }
  if (cids.length > 0) {
    const rows = await tx
      .select({ id: collection.id, title: collection.title })
      .from(collection)
      .where(inArray(collection.id, cids))
    for (const r of rows) titles.set(r.id, r.title)
  }
  return titles
}

/** The store's shareable codes with their terms, newest first, for the AI prompts. */
export async function inboxAiDiscounts(
  tx: StoreTx,
  now: Date = new Date(),
): Promise<InboxAiDiscount[]> {
  const rows = await tx
    .select({
      code: discount.code,
      type: discount.type,
      method: discount.method,
      value: discount.value,
      productValues: discount.productValues,
      appliesTo: discount.appliesTo,
      appliesToIds: discount.appliesToIds,
      minSubtotalPaise: discount.minSubtotalPaise,
      minQuantity: discount.minQuantity,
      customerEligibility: discount.customerEligibility,
      usagePerCustomer: discount.usagePerCustomer,
      marketIds: discount.marketIds,
      endsAt: discount.endsAt,
    })
    .from(discount)
    .where(publicDiscountWhere(now))
    .orderBy(desc(discount.createdAt), desc(discount.id))
    .limit(AI_DISCOUNTS_MAX)
  const narrowed = (kind: string) =>
    rows.filter((r) => r.appliesTo === kind).flatMap((r) => r.appliesToIds)
  const titles = await targetTitles(tx, narrowed('products'), narrowed('collections'))
  return rows.map((r) => {
    const found = r.appliesTo === 'all' ? [] : r.appliesToIds.flatMap((id) => titles.get(id) ?? [])
    return {
      code: r.code ?? '',
      type: r.type,
      method: r.method,
      value: r.value,
      perProductValues: r.productValues !== null && Object.keys(r.productValues).length > 0,
      appliesTo: r.appliesTo,
      targets: found.slice(0, TARGETS_SHOWN),
      moreTargets: Math.max(0, found.length - TARGETS_SHOWN),
      minSubtotalPaise: r.minSubtotalPaise,
      minQuantity: r.minQuantity,
      firstOrderOnly: r.customerEligibility === 'first_time',
      usesPerShopper: r.usagePerCustomer,
      someMarketsOnly: r.marketIds.length > 0,
      endsOn: r.endsAt ? lastIndiaDay(r.endsAt) : null,
    }
  })
}

/**
 * The store's codes that `texts` name (whole word, any case) and that are NOT shareable now:
 * ended, switched off, used up, one-off or limited to some shoppers. An AI text naming one must
 * not reach a shopper, whatever source it came from (usually an old team reply).
 */
export async function staleCodesNamed(
  tx: StoreTx,
  texts: readonly string[],
  now: Date = new Date(),
): Promise<string[]> {
  const upper = texts.join('\n').toUpperCase()
  if (!upper.trim()) return []
  const rows = await tx
    .select({ code: discount.code, shareable: sql<boolean>`${publicDiscountWhere(now)}` })
    .from(discount)
    .where(
      and(
        eq(discount.kind, 'code'),
        isNotNull(discount.code),
        sql`${discount.code} <> '' and strpos(${upper}::text, ${discount.code}) > 0`,
      ),
    )
    .orderBy(discount.code)
  return rows.flatMap((r) =>
    r.code && !r.shareable && texts.some((t) => namesCode(t, r.code ?? '')) ? [r.code] : [],
  )
}

/** The chip under the drafts when one names a code from ACTIVE DISCOUNTS. */
export const ACTIVE_DISCOUNTS_SOURCE = {
  kind: 'discount',
  title: 'Active discounts',
  adminPath: '/discounts',
} as const

/**
 * Reply drafts checked against the Discounts app after the model wrote them: a draft naming a
 * code that is not shareable now is dropped (the prompt already says so; this makes sure), and
 * `namesActive` says whether a kept draft names one of the codes the prompt listed.
 */
export async function checkDraftCodes(
  tx: StoreTx,
  drafts: string[],
  shown: readonly InboxAiDiscount[],
  now: Date = new Date(),
): Promise<{ replies: string[]; namesActive: boolean }> {
  if (drafts.length === 0) return { replies: [], namesActive: false }
  const stale = await staleCodesNamed(tx, drafts, now)
  const replies = drafts.filter((d) => !stale.some((c) => namesCode(d, c)))
  const namesActive = replies.some((d) => shown.some((s) => namesCode(d, s.code)))
  return { replies, namesActive }
}
