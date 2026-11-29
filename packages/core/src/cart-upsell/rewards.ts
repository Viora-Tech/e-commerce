/** SOURCE OF TRUTH: Cart drawer rewards math — WHAT: a reward tier as the automatic discount it owns (`tierDiscountInput`), the same as an in-memory rule for previews (`tierRule`), the upsell discount (`upsellDiscountInput`) and the bar's progress for a cart (`rewardProgress`) / WHY: Publish writes the discounts from these inputs and the bar measures goals with the evaluator's own `goalMeasure`, so the drawer, the cart page and checkout always agree (the Waimers bar-vs-confetti mismatch cannot happen) */
import {
  type DiscountCart,
  type DiscountCartLine,
  type DiscountRule,
  evaluateDiscount,
  goalMeasure,
} from '../discounts/evaluate'
import type { DiscountInput } from '../discounts/schemas'
import type { CartRewards, CartRewardTier, CartUpsells } from './schemas'

/** Rows the app owns carry this in `discount.managed_by`. */
export const CART_UPSELL_MANAGER = 'cart-upsell'

/** Every owned discount stacks with the other kinds; one per kind applies (the engine's rule). */
const STACKS = { products: true, order: true, shipping: true }

/**
 * "Highest tier only": a tier's discount stops where the next higher tier starts, so only the
 * highest tier reached applies. Null (no upper bound) with `all` stacking or for the top tier.
 */
export function tierGoalBelow(
  rewards: Pick<CartRewards, 'stacking' | 'tiers'>,
  tier: CartRewardTier,
): number | null {
  if (rewards.stacking !== 'highest') return null
  const above = rewards.tiers.map((t) => t.goal).filter((g) => g > tier.goal)
  return above.length > 0 ? Math.min(...above) : null
}

/**
 * The automatic discount a tier owns, as the discount form would save it. `goalBelow` is the
 * upper bound from `tierGoalBelow` ("highest tier only").
 */
export function tierDiscountInput(
  tier: CartRewardTier,
  goal: CartRewards['goal'],
  goalBelow: number | null = null,
): DiscountInput {
  const r = tier.reward
  const base = {
    title: tier.label,
    kind: 'automatic' as const,
    code: null,
    minSubtotalPaise: goal === 'amount' ? tier.goal : null,
    minQuantity: goal === 'quantity' ? tier.goal : null,
    goalBelow,
    productValues: null,
    bxgy: null,
    combos: null,
    shippingStates: [],
    maxShippingPaise: null,
    customerEligibility: 'all' as const,
    eligibleIds: [],
    combinesWith: STACKS,
    usageLimit: null,
    usagePerCustomer: null,
    startsAt: null,
    endsAt: null,
    status: 'active' as const,
  }
  switch (r.kind) {
    case 'free_shipping':
      return {
        ...base,
        type: 'shipping',
        method: 'free_shipping',
        value: 0,
        appliesTo: 'all',
        appliesToIds: [],
      }
    case 'percent':
      return {
        ...base,
        type: 'order',
        method: 'percent',
        value: r.value,
        appliesTo: 'all',
        appliesToIds: [],
      }
    case 'fixed':
      return {
        ...base,
        type: 'order',
        method: 'fixed',
        value: r.paise,
        appliesTo: 'all',
        appliesToIds: [],
      }
    case 'gift':
      return {
        ...base,
        type: 'gift',
        method: 'percent',
        value: 10_000,
        appliesTo: 'products',
        appliesToIds: [r.productId],
      }
  }
}

/**
 * The upsell discount: a picked upsell is cheaper when bought with something else (buy X get Y,
 * X = the trigger or any item). Null without a discount or without picked products.
 */
export function upsellDiscountInput(u: CartUpsells): DiscountInput | null {
  if (!u.discount || u.mode !== 'manual' || u.productIds.length === 0) return null
  const anyItem = u.trigger === 'all' || u.triggerIds.length === 0
  const buysCommon = { kind: 'quantity' as const, quantity: 1, amountPaise: 0 }
  return {
    title: u.title || 'Cart upsell',
    type: 'bxgy',
    kind: 'automatic',
    code: null,
    method: u.discount.method,
    value: u.discount.value,
    minSubtotalPaise: null,
    minQuantity: null,
    appliesTo: 'all',
    appliesToIds: [],
    productValues: null,
    bxgy: {
      buys: anyItem
        ? { appliesTo: 'all', ids: [], ...buysCommon }
        : {
            appliesTo: u.trigger === 'collections' ? 'collections' : 'products',
            ids: u.triggerIds,
            ...buysCommon,
          },
      gets: { appliesTo: 'products', ids: u.productIds, quantity: 1 },
      maxUsesPerOrder: null,
    },
    combos: null,
    shippingStates: [],
    maxShippingPaise: null,
    customerEligibility: 'all',
    eligibleIds: [],
    combinesWith: STACKS,
    usageLimit: null,
    usagePerCustomer: null,
    startsAt: null,
    endsAt: null,
    status: 'active',
  }
}

/** A discount input as an evaluator rule, for previews and tests (no row behind it). */
export function inputRule(id: string, input: DiscountInput): DiscountRule {
  return {
    id,
    title: input.title,
    kind: input.kind,
    code: input.code ?? null,
    method: input.method,
    value: input.value,
    type: input.type,
    minSubtotalPaise: input.minSubtotalPaise ?? null,
    minQuantity: input.minQuantity ?? null,
    goalBelow: input.goalBelow ?? null,
    appliesTo: input.appliesTo,
    appliesToIds: input.appliesToIds,
    productValues: input.productValues ?? null,
    bxgy: input.bxgy ?? null,
    combos: input.combos ?? null,
    shippingStates: input.shippingStates,
    maxShippingPaise: input.maxShippingPaise ?? null,
    customerEligibility: input.customerEligibility,
    eligibleIds: input.eligibleIds,
    combinesWith: input.combinesWith,
    usageLimit: input.usageLimit ?? null,
    usagePerCustomer: input.usagePerCustomer ?? null,
    usedCount: 0,
    startsAt: input.startsAt ?? null,
    endsAt: input.endsAt ?? null,
    status: input.status,
  }
}

/** The rule a tier stands for before Publish wrote its row (the editor's preview). */
export function tierRule(
  tier: CartRewardTier,
  goal: CartRewards['goal'],
  goalBelow: number | null = null,
): DiscountRule {
  return inputRule(tier.discountId ?? `tier-${tier.id}`, tierDiscountInput(tier, goal, goalBelow))
}

export type TierProgress = {
  id: string
  label: string
  reward: CartRewardTier['reward']
  goal: number
  /** Where the milestone sits on the bar, 0 to 100. */
  positionPercent: number
  /** The goal is met, measured the way checkout measures it. */
  reached: boolean
  /** Still to add: paise for an amount goal, items for a quantity goal (0 once reached). */
  remaining: number
  /**
   * Reached and taking money off this cart right now. False while reached when the shopper must
   * still add the gift, or when another offer of the same kind gives more.
   */
  applied: boolean
  /** Reached, and a higher tier took over ("highest tier only"): not an offer that lost. */
  superseded: boolean
  /** A gift tier: whether the gift is in the cart already. */
  giftInCart: boolean
  beforeText: string
  afterText: string
}

export type RewardProgress = {
  goal: CartRewards['goal']
  /** How full the bar is, 0 to 100. */
  fillPercent: number
  tiers: TierProgress[]
  /** The first tier not reached yet; null when all are. */
  next: TierProgress | null
  done: boolean
  doneText: string
}

/**
 * The rewards bar for a cart. `rules` maps tier id to its discount (the stored row on the
 * storefront, `tierRule` in the editor); a tier without one is left out. `appliedIds` are the
 * discount ids the resolved cart discount used (null: treat reached as applied, the preview).
 */
export function rewardProgress(
  lines: DiscountCartLine[],
  rewards: CartRewards,
  rules: ReadonlyMap<string, DiscountRule>,
  appliedIds: ReadonlySet<string> | null,
  now: Date = new Date(),
): RewardProgress {
  const cart: DiscountCart = { lines }
  const sorted = [...rewards.tiers].sort((a, b) => a.goal - b.goal)
  const top = sorted.at(-1)?.goal ?? 1
  const tiers: TierProgress[] = []
  for (const t of sorted) {
    const rule = rules.get(t.id)
    if (!rule) continue
    const m = goalMeasure(cart, rule)
    const have = rewards.goal === 'amount' ? m.amountPaise : m.items
    const reached = have >= t.goal && rule.status === 'active'
    const giftInCart =
      t.reward.kind === 'gift' &&
      lines.some((l) => l.productId === (t.reward as { productId: string }).productId)
    const works = evaluateDiscount(cart, rule, { now }).ok
    tiers.push({
      id: t.id,
      label: t.label,
      reward: t.reward,
      goal: t.goal,
      positionPercent: Math.min(100, (t.goal / top) * 100),
      reached,
      remaining: Math.max(0, t.goal - have),
      applied: reached && works && (appliedIds ? appliedIds.has(rule.id) : true),
      superseded: reached && rule.goalBelow != null && have >= rule.goalBelow,
      giftInCart,
      beforeText: t.beforeText,
      afterText: t.afterText,
    })
  }
  const next = tiers.find((t) => !t.reached) ?? null
  // The fill follows the next tier's own measure (a gift's goal leaves the gift out), between
  // the last milestone reached and the next one, so it never passes a milestone not reached.
  const last = [...tiers].reverse().find((t) => t.reached)
  const fromPos = last?.positionPercent ?? 0
  const fromGoal = last?.goal ?? 0
  const fillPercent = !next
    ? tiers.length === 0
      ? 0
      : 100
    : fromPos +
      (next.positionPercent - fromPos) *
        Math.max(
          0,
          Math.min(1, (next.goal - next.remaining - fromGoal) / (next.goal - fromGoal || 1)),
        )
  return {
    goal: rewards.goal,
    fillPercent,
    tiers,
    next,
    done: tiers.length > 0 && next === null,
    doneText: rewards.doneText,
  }
}
