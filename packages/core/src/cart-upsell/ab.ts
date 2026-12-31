/** SOURCE OF TRUTH: Cart drawer A/B split — WHAT: which version of the cart drawer (A or B) a visitor sees (`drawerArm`, the A/B rollouts' own hash on the anonymous visitor id), and Version B as shoppers get it (`versionBLive`: B's look and words over Version A's money offers) / WHY: sticky without a cookie of its own, the same answer on every server; and B never prices anything A does not, because the reward, upsell and product offer discounts are automatic and store-wide, so checkout charges both versions the same */
import { assignArm } from '../rollouts/ab'
import type { CartDrawerConfig } from './schemas'

export type DrawerArm = 'a' | 'b'

/** Most of the traffic Version B may take. */
export const MAX_B_TRAFFIC = 99

/**
 * The version a visitor sees. Only a visitor with an anonymous id (a yes to analytics) can be
 * in the split; everyone else, and crawlers, see Version A and are not counted as B.
 */
export function drawerArm(input: {
  /** Version B's row id (the split's salt). */
  testId: string
  visitorId: string | null
  /** B's share of visitors, 1 to 99. */
  trafficPercent: number
  bot?: boolean | undefined
}): DrawerArm {
  const split = Math.max(1, Math.min(MAX_B_TRAFFIC, Math.round(input.trafficPercent)))
  const arm = assignArm({
    rolloutId: input.testId,
    visitorId: input.visitorId,
    traffic: 100,
    split,
    bot: input.bot === true,
  })
  return arm === 'treatment' ? 'b' : 'a'
}

/**
 * Version B as it goes live: its own sections, look, words, upsell picks, timer and add-ons,
 * with Version A's reward tiers, upsell discount, product offers and post-purchase offer (the
 * discounts behind them are store-wide, so both versions must promise the same prices).
 */
export function versionBLive(b: CartDrawerConfig, a: CartDrawerConfig): CartDrawerConfig {
  return {
    ...b,
    rewards: {
      ...a.rewards,
      showOnEmpty: b.rewards.showOnEmpty,
      doneText: b.rewards.doneText,
    },
    upsells: {
      ...b.upsells,
      discount: a.upsells.discount,
      discountId: a.upsells.discountId,
      autoDiscount: a.upsells.autoDiscount,
      autoDiscountId: a.upsells.autoDiscountId,
      // The upsell discount is on A's picked products: B shows those when A has a discount.
      ...(a.upsells.discount ? { mode: a.upsells.mode, productIds: a.upsells.productIds } : {}),
    },
    productOffers: a.productOffers,
    postPurchase: a.postPurchase,
  }
}
