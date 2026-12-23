/** SOURCE OF TRUTH: Quantity breaks deals — WHAT: list, read, save, pause, duplicate and delete a deal, always together with the one automatic discount it owns / WHY: the deal's price lives on that discount and nowhere else, so what checkout charges is what the merchant saved; every write touches the deal's row, which empties the storefront's cached cards */
import {
  collection,
  discount,
  discountUsage,
  product,
  type QuantityBreakAbTest,
  quantityBreakDeal,
} from '@commerce/db'
import { count, desc, eq, inArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { DealOverlap, findDealConflict } from './overlap'
import {
  type DealInput,
  type DealState,
  type DealTier,
  dealDiscountRow,
  dealState,
  dealTiers,
  QUANTITY_BREAKS_MANAGER,
  tierTexts,
} from './schemas'

export class DealNotFound extends CommerceError {
  constructor(id: string, storeId?: string) {
    super('DEAL_NOT_FOUND', `Deal ${id} was not found`, { storeId })
  }
}

export type DealRecord = {
  id: string
  discountId: string
  name: string
  title: string
  appliesTo: DealInput['appliesTo']
  appliesToIds: string[]
  /** The picked products or collections still in the shop, in the merchant's order. */
  targets: { id: string; title: string }[]
  together: boolean
  tiers: DealTier[]
  defaultQuantity: number
  startsAt: Date | null
  endsAt: Date | null
  state: DealState
  /** Phase 2; null on a deal that never had one. */
  gift: DealInput['gift']
  addon: DealInput['addon']
  abTest: QuantityBreakAbTest | null
  createdAt: Date
  updatedAt: Date
}

type Row = { deal: typeof quantityBreakDeal.$inferSelect; d: typeof discount.$inferSelect }

const rowsQuery = (ctx: StoreContext) =>
  ctx.tx
    .select({ deal: quantityBreakDeal, d: discount })
    .from(quantityBreakDeal)
    .innerJoin(discount, eq(discount.id, quantityBreakDeal.discountId))

/** The titles of the products and collections these deals point at, by id. */
async function targetTitles(ctx: StoreContext, rows: Row[]): Promise<Map<string, string>> {
  const idsOf = (scope: string) => [
    ...new Set(rows.filter((r) => r.d.appliesTo === scope).flatMap((r) => r.d.appliesToIds)),
  ]
  const products = idsOf('products')
  const collections = idsOf('collections')
  const [p, c] = await Promise.all([
    products.length
      ? ctx.tx
          .select({ id: product.id, title: product.title })
          .from(product)
          .where(inArray(product.id, products))
      : [],
    collections.length
      ? ctx.tx
          .select({ id: collection.id, title: collection.title })
          .from(collection)
          .where(inArray(collection.id, collections))
      : [],
  ])
  return new Map([...p, ...c].map((x) => [x.id, x.title]))
}

const toRecord = ({ deal, d }: Row, titles: Map<string, string>): DealRecord => ({
  id: deal.id,
  discountId: d.id,
  name: deal.name,
  title: d.title,
  appliesTo: d.appliesTo,
  appliesToIds: d.appliesToIds,
  targets: d.appliesToIds.flatMap((id) => {
    const title = titles.get(id)
    return title === undefined ? [] : [{ id, title }]
  }),
  together: d.tierCountMode === 'together',
  tiers: dealTiers(d.tiers, deal.tierTexts),
  defaultQuantity: deal.defaultQuantity,
  startsAt: d.startsAt,
  endsAt: d.endsAt,
  state: dealState(d),
  gift: deal.gift,
  addon: deal.addon,
  abTest: deal.abTest,
  createdAt: deal.createdAt,
  updatedAt: deal.updatedAt,
})

/** Every deal, newest first. */
export async function listDeals(ctx: StoreContext): Promise<DealRecord[]> {
  const rows = await rowsQuery(ctx).orderBy(desc(quantityBreakDeal.createdAt))
  const titles = await targetTitles(ctx, rows)
  return rows.map((r) => toRecord(r, titles))
}

export async function getDeal(ctx: StoreContext, id: string): Promise<DealRecord> {
  const [row] = await rowsQuery(ctx).where(eq(quantityBreakDeal.id, id))
  if (!row) throw new DealNotFound(id, ctx.storeId)
  return toRecord(row, await targetTitles(ctx, [row]))
}

/** Refuse a deal that would go live on a product another live deal covers. */
async function assertNoOverlap(
  ctx: StoreContext,
  deal: Pick<DealInput, 'appliesTo' | 'appliesToIds' | 'startsAt' | 'endsAt' | 'status'>,
  id?: string,
): Promise<void> {
  if (deal.status !== 'active') return
  const conflict = await findDealConflict(ctx, { ...deal, id })
  if (conflict) throw new DealOverlap(conflict, ctx.storeId)
}

/** Create (no `id`) or save a deal and its discount. Throws `DealOverlap` when it cannot go live. */
export async function saveDeal(
  ctx: StoreContext,
  input: DealInput,
  id?: string | undefined,
): Promise<{ id: string }> {
  const now = new Date()
  const own = {
    name: input.name,
    tierTexts: tierTexts(input.tiers),
    defaultQuantity: input.defaultQuantity,
    gift: input.gift,
    addon: input.addon,
    updatedAt: now,
  }
  if (id) {
    const current = await getDeal(ctx, id)
    await assertNoOverlap(ctx, input, id)
    await ctx.tx
      .update(discount)
      .set({ ...dealDiscountRow(input), updatedAt: now })
      .where(eq(discount.id, current.discountId))
    await ctx.tx.update(quantityBreakDeal).set(own).where(eq(quantityBreakDeal.id, id))
    return { id }
  }
  await assertNoOverlap(ctx, input)
  const [d] = await ctx.tx
    .insert(discount)
    .values({ storeId: ctx.storeId, ...dealDiscountRow(input) })
    .returning({ id: discount.id })
  if (!d) throw new Error('discount insert returned nothing')
  const [deal] = await ctx.tx
    .insert(quantityBreakDeal)
    .values({ storeId: ctx.storeId, discountId: d.id, ...own })
    .returning({ id: quantityBreakDeal.id })
  if (!deal) throw new Error('deal insert returned nothing')
  return deal
}

/** A stored deal as the form's input (for a pause, a resume or a copy). */
const inputOf = (d: DealRecord, status: DealInput['status']): DealInput => ({
  name: d.name,
  title: d.title,
  appliesTo: d.appliesTo,
  appliesToIds: d.appliesToIds,
  together: d.together,
  tiers: d.tiers,
  defaultQuantity: d.defaultQuantity,
  startsAt: d.startsAt,
  endsAt: d.endsAt,
  status,
  gift: d.gift,
  addon: d.addon,
})

/** Pause a deal, or put it live again (refused when another live deal took one of its products). */
export async function setDealLive(ctx: StoreContext, id: string, live: boolean): Promise<void> {
  const deal = await getDeal(ctx, id)
  await saveDeal(ctx, inputOf(deal, live ? 'active' : 'disabled'), id)
}

/** A paused copy, named "<name> (copy)"; its numbers start at zero. */
export async function duplicateDeal(ctx: StoreContext, id: string): Promise<{ id: string }> {
  const deal = await getDeal(ctx, id)
  return saveDeal(ctx, { ...inputOf(deal, 'disabled'), name: `${deal.name.slice(0, 73)} (copy)` })
}

/**
 * Delete a deal. A discount used on an order stays, switched off, so the order keeps its link to
 * what it was given; an unused one goes with the deal.
 */
export async function deleteDeal(ctx: StoreContext, id: string): Promise<void> {
  const deal = await getDeal(ctx, id)
  const [used] = await ctx.tx
    .select({ n: count() })
    .from(discountUsage)
    .where(eq(discountUsage.discountId, deal.discountId))
  await ctx.tx.delete(quantityBreakDeal).where(eq(quantityBreakDeal.id, id))
  if ((used?.n ?? 0) > 0) {
    await ctx.tx
      .update(discount)
      .set({ status: 'disabled', updatedAt: new Date() })
      .where(eq(discount.id, deal.discountId))
  } else {
    await ctx.tx.delete(discount).where(eq(discount.id, deal.discountId))
  }
}

/** Every deal stops with the app (uninstall): no price may change without its cards on show. */
export async function pauseAllDeals(ctx: StoreContext): Promise<void> {
  const now = new Date()
  await ctx.tx
    .update(discount)
    .set({ status: 'disabled', updatedAt: now })
    .where(eq(discount.managedBy, QUANTITY_BREAKS_MANAGER))
  await ctx.tx.update(quantityBreakDeal).set({ updatedAt: now })
}
