/** SOURCE OF TRUTH: Cart drawer data from a cart — WHAT: turns lines, the resolved discount and the reward tiers into what the drawer draws (`buildDrawerData`), picks the upsells to show (`chooseUpsells`), and builds the editor's preview from sample products with the real evaluator (`previewDrawerData`) / WHY: the storefront and the preview share one sum, so the preview shows what checkout will charge; browser-safe */
import type {
  DrawerAddon,
  DrawerData,
  DrawerLine,
  DrawerRewards,
  DrawerUpsell,
} from '@commerce/blocks/cart-upsell'
import { combineDiscounts } from '../discounts/combine'
import {
  type DiscountCart,
  type DiscountCartLine,
  type DiscountContext,
  type DiscountOutcome,
  type DiscountRule,
  evaluateDiscount,
} from '../discounts/evaluate'
import { inputRule, rewardProgress, tierGoalBelow, tierRule, upsellDiscountInput } from './rewards'
import { type CartDrawerConfig, type CartUpsells, sectionOn } from './schemas'
import { cartGap, gapFirst, gapPool, type UpsellGap } from './upsell-gap'

type Applied = Extract<DiscountOutcome, { ok: true }>

/** Lines in the evaluator's shape (collections per product when the caller knows them). */
export function discountLines(
  lines: DrawerLine[],
  collections?: ReadonlyMap<string, string[]>,
): DiscountCartLine[] {
  return lines.map((l) => ({
    productId: l.productId,
    variantId: l.variantId,
    quantity: l.quantity,
    unitPricePaise: l.unitPricePaise,
    collectionIds: collections?.get(l.productId) ?? [],
  }))
}

/** Whether the upsell trigger matches this cart (any item, a product, or a collection). */
export function upsellTriggered(u: CartUpsells, lines: DiscountCartLine[]): boolean {
  if (lines.length === 0) return false
  if (u.trigger === 'all' || u.triggerIds.length === 0) return true
  const ids = new Set(u.triggerIds)
  return u.trigger === 'products'
    ? lines.some((l) => ids.has(l.productId))
    : lines.some((l) => (l.collectionIds ?? []).some((c) => ids.has(c)))
}

/**
 * The upsells to show, in the candidates' order: each product once, without what is already in
 * the cart (when the merchant hides those), only products with a variant to buy, at most `limit`.
 */
export function chooseUpsells(
  candidates: DrawerUpsell[],
  cartProductIds: ReadonlySet<string>,
  u: Pick<CartUpsells, 'hideInCart' | 'limit'>,
): DrawerUpsell[] {
  const seen = new Set<string>()
  const out: DrawerUpsell[] = []
  for (const c of candidates) {
    if (seen.has(c.productId)) continue
    seen.add(c.productId)
    if (u.hideInCart && cartProductIds.has(c.productId)) continue
    if (!c.variants.some((v) => v.available)) continue
    out.push(c)
    if (out.length >= u.limit) break
  }
  return out
}

type BuildInput = {
  config: CartDrawerConfig
  lines: DrawerLine[]
  upsells: DrawerUpsell[]
  /** `upsells` is the empty cart's automatic pool: each open shows this many at random. */
  pickCount?: number | undefined
  /** Tier id → its discount (stored rows on the storefront, `tierRule` in the preview). */
  tierRules: ReadonlyMap<string, DiscountRule>
  /** The discount in force, as `resolveCartDiscount` (or the preview) worked it out. */
  outcome: Applied | null
  code: string | null
  codeRejected: boolean
  /** The opt-in add-ons, priced on the server. */
  addons?: DrawerAddon[] | undefined
  collections?: ReadonlyMap<string, string[]> | undefined
  now?: Date | undefined
  /** The preview link's draft: its tiers have no discounts yet, so reached counts as applied. */
  draft?: boolean | undefined
  /** "Close the gap" (`cartGap`): the upsells' heading names it while there are picks. */
  upsellGap?: UpsellGap | null | undefined
}

/** What the drawer draws for this cart. Every amount comes from the lines and the outcome. */
export function buildDrawerData(input: BuildInput): DrawerData {
  const { config, lines, outcome } = input
  const dl = discountLines(lines, input.collections)
  const subtotalPaise = lines.reduce((n, l) => n + l.linePaise, 0)
  const parts = outcome ? (outcome.parts ?? [outcome]) : []
  const discountPaise = outcome ? Math.min(outcome.amountPaise, subtotalPaise) : 0
  const appliedIds = new Set(parts.map((p) => p.discount.id))
  const compareSavings = lines.reduce(
    (n, l) =>
      l.compareAtPaise !== null && l.compareAtPaise > l.unitPricePaise
        ? n + (l.compareAtPaise - l.unitPricePaise) * l.quantity
        : n,
    0,
  )
  let rewards: DrawerRewards | null = null
  if (sectionOn(config, 'rewards') && config.rewards.tiers.length > 0) {
    const applied = input.draft ? null : appliedIds
    const p = rewardProgress(dl, config.rewards, input.tierRules, applied, input.now)
    rewards = {
      goal: p.goal,
      fillPercent: p.fillPercent,
      nextId: p.next?.id ?? null,
      done: p.done,
      doneText: p.doneText,
      tiers: p.tiers.map((t) => ({
        id: t.id,
        label: t.label,
        kind: t.reward.kind,
        goal: t.goal,
        positionPercent: t.positionPercent,
        reached: t.reached,
        remaining: t.remaining,
        applied: t.applied,
        superseded: t.superseded,
        giftVariantId: t.reward.kind === 'gift' ? t.reward.variantId : null,
        giftInCart: t.giftInCart,
        beforeText: t.beforeText,
        afterText: t.afterText,
      })),
    }
  }
  return {
    lines,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    subtotalPaise,
    discounts: parts.map((p) => ({
      label: p.discount.code ?? p.label,
      code: p.discount.code,
      amountPaise: p.amountPaise,
    })),
    discountPaise,
    code: input.code,
    codeRejected: input.codeRejected,
    freeShipping: Boolean(outcome?.freeShipping),
    totalPaise: subtotalPaise - discountPaise,
    savingsPaise: (config.lineItems.compareAt ? compareSavings : 0) + discountPaise,
    rewards,
    upsells: input.upsells,
    ...(input.pickCount ? { pickCount: input.pickCount } : {}),
    ...(input.upsellGap && input.upsells.length > 0 ? { upsellGap: input.upsellGap } : {}),
    addons: sectionOn(config, 'addons') ? (input.addons ?? []) : [],
  }
}

/**
 * The add-ons as the drawer offers them: each with its variant's price from `cards` (null
 * price: not on sale, left out), and the cart line that holds it when the shopper ticked it.
 * One that is out of stock or on pre-order is left out, unless the cart holds it already (so it
 * can still be unticked): an extra ships with the order.
 */
export function drawerAddons(
  config: CartDrawerConfig,
  cards: readonly DrawerUpsell[],
  lines: readonly DrawerLine[],
): DrawerAddon[] {
  return config.addons.flatMap((a) => {
    const v = cards
      .find((c) => c.productId === a.productId)
      ?.variants.find((x) => x.id === a.variantId)
    if (!v) return []
    const line = lines.find((l) => l.variantId === a.variantId)
    const available = v.available && !v.preorder
    if (!available && !line) return []
    return [
      {
        id: a.id,
        kind: a.kind,
        title: a.title,
        description: a.description,
        variantId: a.variantId,
        pricePaise: v.pricePaise,
        available,
        lineId: line?.id ?? null,
      },
    ]
  })
}

/**
 * The tier rules a config stands for before (or without) stored rows: the editor preview and
 * the draft preview link draw the bar from these (display only; Publish writes the discounts).
 */
export function configTierRules(config: CartDrawerConfig): Map<string, DiscountRule> {
  const r = config.rewards
  return new Map(r.tiers.map((t) => [t.id, tierRule(t, r.goal, tierGoalBelow(r, t))]))
}

/**
 * The editor's live preview: sample lines and upsells priced with the draft's own reward and
 * upsell discounts through the real evaluator and Combinations, so what the merchant sees is
 * what checkout will do once published.
 */
export function previewDrawerData(
  config: CartDrawerConfig,
  lines: DrawerLine[],
  upsellCandidates: DrawerUpsell[],
  now: Date = new Date(),
): DrawerData {
  const tierRules = configTierRules(config)
  const upsellInput = upsellDiscountInput(config.upsells)
  const rules = [
    ...tierRules.values(),
    ...(upsellInput ? [inputRule(config.upsells.discountId ?? 'upsell', upsellInput)] : []),
  ]
  const cart: DiscountCart = { lines: discountLines(lines) }
  const applied = rules.map((r) => evaluateDiscount(cart, r)).filter((o): o is Applied => o.ok)
  const outcome = combineDiscounts(cart, null, applied, new Map<string, DiscountContext>())
  const inCart = new Set(lines.map((l) => l.productId))
  const showUpsells =
    lines.length === 0
      ? sectionOn(config, 'recommendations')
      : sectionOn(config, 'upsells') && upsellTriggered(config.upsells, cart.lines)
  const gap = showUpsells ? cartGap(config, cart.lines, tierRules) : null
  const chosen = showUpsells
    ? chooseUpsells(upsellCandidates, inCart, {
        ...config.upsells,
        limit: gap ? gapPool(config.upsells.limit) : config.upsells.limit,
      })
    : []
  const data = buildDrawerData({
    config,
    lines,
    upsells: gap ? gapFirst(chosen, gap.remainingPaise).slice(0, config.upsells.limit) : chosen,
    upsellGap: gap,
    tierRules,
    outcome,
    code: null,
    codeRejected: false,
    addons: drawerAddons(config, upsellCandidates, lines),
  })
  return config.delivery.enabled && lines.length > 0
    ? { ...data, deliveryBy: sampleDeliveryBy(now) }
    : data
}

/** Days ahead the preview's sample delivery date sits (the store's own days decide live). */
const SAMPLE_DELIVERY_DAYS = 4

/** The preview's "Get it by" date: a few days from today, as the drawer words it. */
export function sampleDeliveryBy(now: Date): { date: string; label: string } {
  const d = new Date(now.getTime() + SAMPLE_DELIVERY_DAYS * 86_400_000)
  const date = d.toISOString().slice(0, 10)
  const label = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T00:00:00Z`))
  return { date, label }
}
