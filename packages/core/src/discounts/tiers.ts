/** SOURCE OF TRUTH: quantity tiers on a discount — WHAT: the parts of an outcome that are, what an order keeps of them, and the next tiers a cart could still reach / WHY: the maths itself is `@commerce/money`'s `tierGroupsOf`, which the product page shares; this is only how the discount engine carries it */
import type { DiscountUsageTier } from '@commerce/db'
import { type QuantityTier, type TierGroup, tierGroupsOf } from '@commerce/money'
import { type DiscountCart, type DiscountOutcome, discountClass, eligibleLines } from './evaluate'

type Applied = Extract<DiscountOutcome, { ok: true }>

/** The tiered discounts inside a cart's outcome, whether it applied alone or with others. */
export function tieredParts(outcome: Applied | null): (Applied & { tierGroups: TierGroup[] })[] {
  if (!outcome) return []
  return (outcome.parts ?? [outcome]).flatMap((p) =>
    p.tierGroups ? [{ ...p, tierGroups: p.tierGroups }] : [],
  )
}

/** What an order keeps of its tiers (`discount_usage.tiers`); null for any other discount. */
export function usageTiers(part: Pick<Applied, 'tierGroups'>): DiscountUsageTier[] | null {
  if (!part.tierGroups) return null
  return part.tierGroups.flatMap((g) =>
    g.tier
      ? [
          {
            productIds: g.productIds,
            items: g.items,
            tierQuantity: g.tier.quantity,
            grossPaise: g.grossPaise,
            amountPaise: g.amountPaise,
          },
        ]
      : [],
  )
}

/** "Add 1 more and save ₹1,125": a deal, its products in the cart and what the next tier gives. */
export type TierNudge = {
  discountId: string
  title: string
  productIds: string[]
  needed: number
  tier: QuantityTier
  amountPaise: number
}

/**
 * The next tiers within reach, nearest first. A deal is only offered when it prices this
 * cart already, or when no other product discount does: checkout gives one product discount, so a
 * nudge must never promise a tier that another discount (the shopper's code) would then displace.
 */
export function tierNudges(
  cart: DiscountCart,
  outcome: Applied | null,
  evaluated: readonly DiscountOutcome[],
): TierNudge[] {
  const parts = outcome ? (outcome.parts ?? [outcome]) : []
  const otherProduct = parts.some((p) => discountClass(p.discount) === 'products' && !p.tierGroups)
  if (otherProduct) return []
  return evaluated
    .flatMap((o) => {
      if (!o.ok && o.reason !== 'min_quantity') return []
      const d = o.discount
      const groups = tierGroupsOf(eligibleLines(cart, d), d.tiers ?? [], d.tierCountMode)
      return groups.flatMap((g) =>
        g.next
          ? [
              {
                discountId: d.id,
                title: d.title,
                productIds: g.productIds,
                needed: g.next.needed,
                tier: g.next.tier,
                amountPaise: g.next.amountPaise,
              },
            ]
          : [],
      )
    })
    .sort((a, b) => a.needed - b.needed || b.amountPaise - a.amountPaise)
}
