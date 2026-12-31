/** SOURCE OF TRUTH: "close the gap" upsell order — WHAT: the reward gap a cart has left (`upsellGap`: the next amount tier not reached and the paise still to add) and the picks reordered so the ones whose price closes it come first, nearest first (`gapFirst`) / WHY: "Add ₹X more for free shipping" sells best with items near X beside it; pure (paise integers), shared by the storefront drawer and the editor preview */
import type { DrawerUpsell, DrawerVariant } from '@commerce/blocks/cart-upsell'
import type { DiscountCartLine, DiscountRule } from '../discounts/evaluate'
import { type RewardProgress, rewardProgress } from './rewards'
import { type CartDrawerConfig, type CartUpsells, sectionOn } from './schemas'

/** The gap the drawer offers to close: paise still to add and the tier's label. */
export type UpsellGap = { remainingPaise: number; reward: string }

/** How many candidates to read when the gap reorders them (more choice, then cut to `limit`). */
export function gapPool(limit: number): number {
  return Math.min(12, Math.max(limit, limit * 3))
}

/**
 * The gap for this cart: the next tier not reached on an amount goal, while the merchant turned
 * "close the gap" on and the cart holds something. Null otherwise (quantity goals included).
 */
export function upsellGap(
  u: Pick<CartUpsells, 'closeGap'>,
  progress: Pick<RewardProgress, 'goal' | 'next'> | null,
  cartHasLines: boolean,
): UpsellGap | null {
  if (!u.closeGap || !cartHasLines || !progress || progress.goal !== 'amount') return null
  const next = progress.next
  if (!next || next.remaining <= 0) return null
  return { remainingPaise: next.remaining, reward: next.label }
}

/**
 * The gap for a cart's lines from its config and tier rules (the stored rows on the storefront,
 * `configTierRules` in the preview), measured the way checkout measures the goal. The rewards
 * section must be on: the bar is what names the reward.
 */
export function cartGap(
  config: CartDrawerConfig,
  lines: DiscountCartLine[],
  rules: ReadonlyMap<string, DiscountRule>,
  now?: Date | undefined,
): UpsellGap | null {
  if (!config.upsells.closeGap || lines.length === 0) return null
  if (!sectionOn(config, 'rewards') || config.rewards.tiers.length === 0) return null
  const progress = rewardProgress(lines, config.rewards, rules, null, now)
  return upsellGap(config.upsells, progress, true)
}

/** The variant a card shows first: in stock, else on pre-order (the drawer card's own pick). */
function shownVariant(u: DrawerUpsell): DrawerVariant | undefined {
  return u.variants.find((v) => v.available && !v.preorder) ?? u.variants.find((v) => v.available)
}

/**
 * The picks with the ones that close the gap first: an in-stock card (not a pre-order: it ships
 * later) whose shown price is at least the gap, the nearest price above the gap first. The rest
 * follow in their own order; nothing is dropped.
 */
export function gapFirst(upsells: readonly DrawerUpsell[], gapPaise: number): DrawerUpsell[] {
  const closers: { u: DrawerUpsell; over: number; i: number }[] = []
  const rest: DrawerUpsell[] = []
  upsells.forEach((u, i) => {
    const v = shownVariant(u)
    if (v && !v.preorder && v.pricePaise >= gapPaise) {
      closers.push({ u, over: v.pricePaise - gapPaise, i })
    } else {
      rest.push(u)
    }
  })
  closers.sort((a, b) => a.over - b.over || a.i - b.i)
  return [...closers.map((c) => c.u), ...rest]
}
