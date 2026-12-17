import 'server-only'

/** SOURCE OF TRUTH: quantity breaks on the cart's lines — WHAT: each line's share of the tier its items reached, and the one nudge worth showing / WHY: the cart page, the Blocks cart, the drawer and checkout all read these from the same discount the order is priced with; pure, so it is tested without a cart */
import type { CartLineBreak, CartNudge } from '@commerce/blocks/quantity-breaks'
import { allocatePaise, type CartLineView, type TierNudge, type tieredParts } from '@commerce/core'
import type { QuantityTier } from '@commerce/money'

const percentOf = (tier: QuantityTier) => (tier.method === 'percent' ? tier.value / 100 : null)

/** A deal's lines by id, each with its part of the saving; the parts add up to the discount. */
export function cartLineBreaks(
  lines: readonly CartLineView[],
  tiers: ReturnType<typeof tieredParts>,
): Record<string, CartLineBreak> {
  const out: Record<string, CartLineBreak> = {}
  for (const g of tiers.flatMap((t) => t.tierGroups)) {
    if (!g.tier || g.amountPaise <= 0) continue
    const { tier, items, amountPaise } = g
    const mine = lines.filter((l) => l.productId && g.productIds.includes(l.productId))
    // Whole rupees stay whole on every line, as on the tier cards.
    const unit = amountPaise % 100 === 0 ? 100 : 1
    const shares = allocatePaise(
      amountPaise / unit,
      mine.map((l) => l.linePaise),
    )
    mine.forEach((l, i) => {
      out[l.id] = {
        items,
        percent: percentOf(tier),
        savedPaise: (shares[i] ?? 0) * unit,
        groupSavedPaise: amountPaise,
      }
    })
  }
  return out
}

/** The nearest next tier the stock still allows; null when there is none to suggest. */
export function cartNudge(
  lines: readonly CartLineView[],
  nudges: readonly TierNudge[],
): CartNudge | null {
  for (const n of nudges) {
    const mine = lines.filter((l) => l.productId && n.productIds.includes(l.productId))
    const room = mine.reduce(
      (sum, l) => sum + (l.preorder ? 0 : Math.max(0, l.available - l.quantity)),
      0,
    )
    if (room < n.needed) continue
    const titles = new Set(mine.map((l) => l.productTitle))
    return {
      needed: n.needed,
      product: titles.size === 1 ? ([...titles][0] ?? null) : null,
      percent: percentOf(n.tier),
      amountPaise: n.amountPaise,
    }
  }
  return null
}
