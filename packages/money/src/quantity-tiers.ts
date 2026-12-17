import { roundToWholeUnit } from './format'

/**
 * SOURCE OF TRUTH KEYWORDS: quantity tiers, quantity breaks, tierGroupsOf, tierAmount, volume price
 * WHAT:  What a deal with quantity tiers takes off a set of items: which tier each group of items
 *        reached, the amount, and what the next tier up would give.
 * WHY:   The product page's cards (`@commerce/blocks/quantity-breaks`), the cart, checkout and the
 *        order (`evaluateDiscount` in `@commerce/core`) must show one price, so all of them call
 *        this one pure function.
 */

/**
 * From `quantity` items on: `percent` (basis points) or `fixed` (minor units) off each item, or
 * `price`, what a set of `quantity` items costs (minor units).
 */
export type QuantityTier = {
  quantity: number
  method: 'percent' | 'fixed' | 'price'
  value: number
}

/** A cart line, as far as tiers read it. */
export type TierLine = { productId: string; quantity: number; unitPricePaise: number }

/** Count each product on its own (its variants mix), or every product of the deal together. */
export type TierCountMode = 'per_product' | 'together'

/** One group of items counted together and the tier it reached. */
export type TierGroup = {
  productIds: string[]
  items: number
  grossPaise: number
  /** The tier the group reached; null below the first one that gives anything. */
  tier: QuantityTier | null
  amountPaise: number
  /** The next tier up: how many more items, and the whole saving the group would then have. */
  next: { tier: QuantityTier; needed: number; amountPaise: number } | null
}

const itemsOf = (lines: readonly TierLine[]) => lines.reduce((n, l) => n + l.quantity, 0)
const grossOf = (lines: readonly TierLine[]) =>
  lines.reduce((n, l) => n + l.quantity * l.unitPricePaise, 0)

/** What a tier takes off these lines: every item gets the tier's price, never below zero. */
export function tierAmount(lines: readonly TierLine[], tier: QuantityTier): number {
  const gross = grossOf(lines)
  if (tier.method === 'percent') {
    return Math.max(0, Math.min(gross, roundToWholeUnit((gross * tier.value) / 10_000)))
  }
  if (tier.method === 'fixed') {
    return lines.reduce((n, l) => n + Math.min(tier.value, l.unitPricePaise) * l.quantity, 0)
  }
  // A set price covers `quantity` items; more items pay the same price each, to a whole unit.
  const items = itemsOf(lines)
  const total =
    items === tier.quantity
      ? tier.value
      : roundToWholeUnit((tier.value * items) / Math.max(1, tier.quantity))
  return Math.max(0, gross - total)
}

/** The highest tier the count reaches. */
const reachedTier = (tiers: readonly QuantityTier[], items: number): QuantityTier | null =>
  tiers.reduce<QuantityTier | null>(
    (best, t) => (t.quantity <= items && t.quantity > (best?.quantity ?? 0) ? t : best),
    null,
  )

/** The lines with `extra` more of the cheapest item, for "add N more and save". */
function withMore(lines: readonly TierLine[], extra: number): TierLine[] {
  const [cheapest] = [...lines].sort((a, b) => a.unitPricePaise - b.unitPricePaise)
  return cheapest ? [...lines, { ...cheapest, quantity: extra }] : [...lines]
}

function groupOf(lines: readonly TierLine[], tiers: readonly QuantityTier[]): TierGroup {
  const items = itemsOf(lines)
  const tier = reachedTier(tiers, items)
  const amountPaise = tier ? tierAmount(lines, tier) : 0
  const next = tiers
    .filter((t) => t.quantity > items)
    .sort((a, b) => a.quantity - b.quantity)
    .map((t) => ({
      tier: t,
      needed: t.quantity - items,
      amountPaise: tierAmount(withMore(lines, t.quantity - items), t),
    }))
    .find((n) => n.amountPaise > amountPaise)
  return {
    productIds: [...new Set(lines.map((l) => l.productId))],
    items,
    grossPaise: grossOf(lines),
    tier: amountPaise > 0 ? tier : null,
    amountPaise,
    next: next ?? null,
  }
}

/** The groups a deal makes of its lines, one per product or a single one, each with its tier. */
export function tierGroupsOf(
  lines: readonly TierLine[],
  tiers: readonly QuantityTier[],
  mode: TierCountMode = 'per_product',
): TierGroup[] {
  if (tiers.length === 0 || lines.length === 0) return []
  if (mode === 'together') return [groupOf(lines, tiers)]
  const byProduct = new Map<string, TierLine[]>()
  for (const l of lines) byProduct.set(l.productId, [...(byProduct.get(l.productId) ?? []), l])
  return [...byProduct.values()].map((group) => groupOf(group, tiers))
}
