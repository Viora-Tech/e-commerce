/** SOURCE OF TRUTH: one live deal per product — WHAT: the live (or scheduled) deal that already covers a product another deal is about to cover in the same days, and how many products they share / WHY: two tier cards with two prices on one product would confuse shoppers, so going live is refused and the other deal is named */
import { collectionProduct, discount, quantityBreakDeal } from '@commerce/db'
import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import type { DealInput } from './schemas'

type Scope = Pick<DealInput, 'appliesTo' | 'appliesToIds'>
type Dates = { startsAt: Date | null; endsAt: Date | null }

export type DealConflict = {
  dealId: string
  name: string
  /** How many products both cover; null when one of them covers the whole shop. */
  products: number | null
}

/** Another live deal already covers some of these products. */
export class DealOverlap extends CommerceError {
  readonly conflict: DealConflict

  constructor(conflict: DealConflict, storeId?: string) {
    const some =
      conflict.products === null
        ? 'products'
        : conflict.products === 1
          ? '1 product'
          : `${conflict.products} products`
    super('DEAL_OVERLAP', `"${conflict.name}" is already live on ${some} in this deal`, { storeId })
    this.conflict = conflict
  }
}

/** Whether two date windows share a moment; an open side never ends. */
function datesOverlap(a: Dates, b: Dates): boolean {
  const starts = (d: Dates) => d.startsAt?.getTime() ?? Number.NEGATIVE_INFINITY
  const ends = (d: Dates) => d.endsAt?.getTime() ?? Number.POSITIVE_INFINITY
  return starts(a) < ends(b) && starts(b) < ends(a)
}

/** The products a deal covers; null for the whole shop. */
async function productsOf(ctx: StoreContext, scope: Scope): Promise<Set<string> | null> {
  if (scope.appliesTo === 'all') return null
  if (scope.appliesTo === 'products') return new Set(scope.appliesToIds)
  if (scope.appliesToIds.length === 0) return new Set()
  const rows = await ctx.tx
    .select({ id: collectionProduct.productId })
    .from(collectionProduct)
    .where(inArray(collectionProduct.collectionId, scope.appliesToIds))
  return new Set(rows.map((r) => r.id))
}

/** The first live or scheduled deal that shares a product with this one; null when none does. */
export async function findDealConflict(
  ctx: StoreContext,
  deal: Scope & Dates & { id?: string | undefined },
  now = new Date(),
): Promise<DealConflict | null> {
  const rows = await ctx.tx
    .select({
      id: quantityBreakDeal.id,
      name: quantityBreakDeal.name,
      appliesTo: discount.appliesTo,
      appliesToIds: discount.appliesToIds,
      startsAt: discount.startsAt,
      endsAt: discount.endsAt,
    })
    .from(quantityBreakDeal)
    .innerJoin(discount, eq(discount.id, quantityBreakDeal.discountId))
    .where(
      and(eq(discount.status, 'active'), or(isNull(discount.endsAt), gt(discount.endsAt, now))),
    )
    .orderBy(quantityBreakDeal.createdAt)
  const others = rows.filter((r) => r.id !== deal.id && datesOverlap(r, deal))
  if (others.length === 0) return null
  const mine = await productsOf(ctx, deal)
  for (const other of others) {
    const theirs = await productsOf(ctx, other)
    if (mine === null || theirs === null) {
      const none = mine?.size === 0 || theirs?.size === 0
      if (!none) return { dealId: other.id, name: other.name, products: null }
      continue
    }
    const shared = [...mine].filter((id) => theirs.has(id)).length
    if (shared > 0) return { dealId: other.id, name: other.name, products: shared }
  }
  return null
}
