/** SOURCE OF TRUTH: the deal on one product — WHAT: the live deals that cover a product (`productDeals`, cacheable) and the one whose dates include this moment (`dealNow`), in the shape the tier cards draw / WHY: the product page, its Add to cart action and the old Cart app bars' hiding all ask the same question; a deal's start or end must act at once, so dates are checked per request, not in the cache */
import type { QuantityBreakDeal } from '@commerce/blocks/quantity-breaks'
import {
  collectionProduct,
  discount,
  product,
  type QuantityBreakAbTest,
  quantityBreakDeal,
} from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { dealArm, dealVersion } from './ab-test'
import { type DealAddon, type DealGift, dealState, dealTiers } from './schemas'
import { quantityBreaksState } from './settings'

export type ProductDeal = QuantityBreakDeal & {
  startsAt: Date | null
  endsAt: Date | null
  /** Phase 2, server only: the gift, the add-ons and the A/B test (`dealNow` drops them). */
  gift: DealGift | null
  addon: DealAddon | null
  abTest: QuantityBreakAbTest | null
}

/** Every switched-on deal covering the product, oldest first; none without the app. */
export async function productDeals(ctx: StoreContext, productId: string): Promise<ProductDeal[]> {
  const { installed } = await quantityBreaksState(ctx.tx, ctx.storeId)
  if (!installed) return []
  const rows = await ctx.tx
    .select({ deal: quantityBreakDeal, d: discount })
    .from(quantityBreakDeal)
    .innerJoin(discount, eq(discount.id, quantityBreakDeal.discountId))
    .where(eq(discount.status, 'active'))
    .orderBy(quantityBreakDeal.createdAt)
  if (rows.length === 0) return []
  const [[p], inCollections] = await Promise.all([
    ctx.tx
      .select({ giftCard: product.isGiftCard })
      .from(product)
      .where(and(eq(product.id, productId))),
    ctx.tx
      .select({ id: collectionProduct.collectionId })
      .from(collectionProduct)
      .where(eq(collectionProduct.productId, productId)),
  ])
  // A gift card takes no discount at checkout, so it never shows tiers either.
  if (!p || p.giftCard) return []
  const mine = new Set([productId, ...inCollections.map((c) => c.id)])
  return rows
    .filter(({ d }) => d.appliesTo === 'all' || d.appliesToIds.some((id) => mine.has(id)))
    .map(({ deal, d }) => ({
      id: deal.id,
      title: d.title,
      tiers: dealTiers(d.tiers, deal.tierTexts),
      defaultQuantity: deal.defaultQuantity,
      startsAt: d.startsAt,
      endsAt: d.endsAt,
      gift: deal.gift,
      addon: deal.addon,
      abTest: deal.abTest,
    }))
}

/** The deal running now, with everything the server keeps. */
export function liveDeal(deals: readonly ProductDeal[], now = new Date()): ProductDeal | null {
  return deals.find((d) => dealState({ ...d, status: 'active' }, now) === 'active') ?? null
}

/** The deal running now, without its dates, extras' setup or test (they stay on the server). */
export function dealNow(deals: readonly ProductDeal[], now = new Date()): QuantityBreakDeal | null {
  const live = liveDeal(deals, now)
  if (!live) return null
  const { startsAt: _s, endsAt: _e, gift: _g, addon: _a, abTest: _t, ...deal } = live
  return deal
}

/**
 * The tiers one visitor gets on the deal running now: version B's under a running A/B test (with
 * the deal's own words where the quantities match), null when B is "no deal".
 */
export function visitorTiers(live: ProductDeal, visitorId: string | null, bot = false) {
  const arm = dealArm(live.abTest, visitorId, bot)
  const v = dealVersion(
    { live: true, tiers: live.tiers, gift: live.gift, addon: live.addon },
    live.abTest,
    arm,
  )
  if (!v.live) return { arm, version: null }
  const tiers = arm === 'b' ? dealTiers(v.tiers, live.tiers) : live.tiers
  return { arm, version: { ...v, tiers } }
}
