/** SOURCE OF TRUTH: tests for the Cart drawer's offer math — WHAT: bundles as combo deals and their shown price, quantity breaks (exactly the tier reached applies), the post-purchase price and which orders may take it, "highest tier only" rewards, and the A/B version draw / WHY: the product page, the drawer and checkout must show one price; Version B must never price differently from A */
import { describe, expect, it } from 'vitest'
import { combineDiscounts } from '../discounts/combine'
import { type DiscountCartLine, evaluateDiscount } from '../discounts/evaluate'
import { drawerArm, versionBLive } from './ab'
import type { CartBreakOffer, CartBundle } from './offer-schemas'
import {
  breakDiscountInputs,
  breakPrices,
  bundleDiscountInput,
  bundlePrice,
  offerUnitPrice,
  postPurchaseRefusal,
} from './offers'
import { inputRule, rewardProgress, tierGoalBelow, tierRule } from './rewards'
import { type CartRewards, defaultCartDrawerConfig } from './schemas'

const P = '00000000-0000-4000-8000-000000000001'
const Q = '00000000-0000-4000-8000-000000000002'
const R = '00000000-0000-4000-8000-000000000003'

const line = (productId: string, unit: number, quantity = 1): DiscountCartLine => ({
  productId,
  variantId: `${productId.slice(0, -1)}9`,
  quantity,
  unitPricePaise: unit,
  collectionIds: [],
})

const bundle = (over: Partial<CartBundle> = {}): CartBundle => ({
  id: 'bund1',
  productId: P,
  itemIds: [Q, R],
  title: 'Better together',
  discount: { method: 'percent', value: 1000 },
  discountId: null,
  ...over,
})

describe('bundles', () => {
  it('is a combo deal over every item once, display only without a discount', () => {
    const input = bundleDiscountInput(bundle())
    expect(input).toMatchObject({ type: 'combo', kind: 'automatic', value: 0 })
    expect(input?.combos?.[0]?.items.map((i) => i.id)).toEqual([P, Q, R])
    expect(bundleDiscountInput(bundle({ discount: null }))).toBeNull()
    expect(bundleDiscountInput(bundle({ itemIds: [] }))).toBeNull()
  })

  it('the shown bundle price is what checkout takes off a cart with every item', () => {
    const items = [
      { productId: P, variantId: 'p', unitPricePaise: 99_900 },
      { productId: Q, variantId: 'q', unitPricePaise: 49_900 },
      { productId: R, variantId: 'r', unitPricePaise: 19_900 },
    ]
    const price = bundlePrice(bundle(), items)
    expect(price.totalPaise).toBe(169_700)
    const rule = inputRule('b', bundleDiscountInput(bundle()) as never)
    const cart = { lines: [line(P, 99_900), line(Q, 49_900), line(R, 19_900)] }
    const at = evaluateDiscount(cart, rule)
    expect(at.ok && at.amountPaise).toBe(price.savingPaise)
    expect(price.bundlePaise).toBe(price.totalPaise - price.savingPaise)
    // Two of the three: no bundle price.
    expect(evaluateDiscount({ lines: cart.lines.slice(0, 2) }, rule).ok).toBe(false)
  })

  it('a fixed bundle discount never takes more than the set costs', () => {
    const b = bundle({ discount: { method: 'fixed', value: 500_000 }, itemIds: [Q] })
    const p = bundlePrice(b, [
      { productId: P, variantId: 'p', unitPricePaise: 1_000 },
      { productId: Q, variantId: 'q', unitPricePaise: 1_000 },
    ])
    expect(p).toEqual({ totalPaise: 2_000, bundlePaise: 0, savingPaise: 2_000 })
  })
})

const breaks: CartBreakOffer = {
  id: 'brk01',
  productIds: [P, Q],
  title: 'Buy more',
  tiers: [
    { quantity: 1, percent: 0, label: 'Buy 1', popular: false, discountId: null },
    { quantity: 3, percent: 1500, label: 'Buy 3', popular: false, discountId: null },
    { quantity: 2, percent: 1000, label: 'Buy 2', popular: true, discountId: null },
  ],
}

describe('quantity breaks', () => {
  it('one discount per tier with a discount, each stopping at the next tier', () => {
    const inputs = breakDiscountInputs(breaks)
    expect(inputs.map((i) => [i.index, i.input.minQuantity, i.input.goalBelow])).toEqual([
      [2, 2, 3],
      [1, 3, null],
    ])
    expect(inputs.every((i) => i.input.type === 'products')).toBe(true)
  })

  it('exactly the tier reached applies at checkout, and the shown price matches', () => {
    const rules = breakDiscountInputs(breaks).map((x, i) => inputRule(`r${i}`, x.input))
    const prices = breakPrices(breaks, { productId: P, variantId: 'p9', unitPricePaise: 10_000 })
    expect(prices.map((p) => [p.quantity, p.pricePaise])).toEqual([
      [1, 10_000],
      [2, 18_000],
      [3, 25_500],
    ])
    for (const q of [1, 2, 3, 4, 7]) {
      const cart = { lines: [line(P, 10_000, q)] }
      const applied = rules
        .map((r) => evaluateDiscount(cart, r))
        .filter((o): o is Extract<typeof o, { ok: true }> => o.ok)
      expect(applied.length).toBeLessThanOrEqual(1)
      const off = combineDiscounts(cart, null, applied, new Map())?.amountPaise ?? 0
      const shown = prices.findLast((p) => p.quantity <= q)
      if (q <= 3) expect(q * 10_000 - off).toBe(shown?.pricePaise)
    }
    // Two different products of the offer count together.
    const mixed = { lines: [line(P, 10_000), line(Q, 10_000)] }
    expect(rules.some((r) => evaluateDiscount(mixed, r).ok)).toBe(true)
  })
})

describe('post-purchase', () => {
  const order = {
    status: 'open',
    paymentMethod: 'cod',
    checkoutPaidAt: null,
    fulfillmentStatus: 'unfulfilled',
    importedFrom: null,
    placedAt: new Date('2026-11-29T10:00:00Z'),
  }
  const pp = { enabled: true, windowMinutes: 30 }
  const at = (min: number) => new Date(order.placedAt.getTime() + min * 60_000)

  it('prices one unit at the offer, never below zero', () => {
    expect(offerUnitPrice(49_900, { method: 'percent', value: 1000 })).toBe(44_910)
    expect(offerUnitPrice(49_900, { method: 'fixed', value: 60_000 })).toBe(0)
    expect(offerUnitPrice(49_900, null)).toBe(49_900)
  })

  it('only an unpaid, unpacked cash on delivery order within the window', () => {
    expect(postPurchaseRefusal(pp, order, at(10))).toBeNull()
    expect(postPurchaseRefusal(pp, order, at(31))).toBe('window_over')
    expect(postPurchaseRefusal({ ...pp, enabled: false }, order, at(1))).toBe('off')
    expect(postPurchaseRefusal(pp, { ...order, paymentMethod: 'razorpay' }, at(1))).toBe('not_cod')
    expect(postPurchaseRefusal(pp, { ...order, checkoutPaidAt: at(0) }, at(1))).toBe('paid')
    expect(postPurchaseRefusal(pp, { ...order, status: 'cancelled' }, at(1))).toBe('not_open')
    expect(postPurchaseRefusal(pp, { ...order, fulfillmentStatus: 'partial' }, at(1))).toBe(
      'packed',
    )
    expect(postPurchaseRefusal(pp, { ...order, importedFrom: 'shopify' }, at(1))).toBe('imported')
  })
})

describe('highest tier only', () => {
  const tiers: CartRewards['tiers'] = [
    {
      id: 'ship1',
      goal: 50_000,
      reward: { kind: 'free_shipping' },
      label: 'Free shipping',
      beforeText: '',
      afterText: '',
      discountId: null,
    },
    {
      id: 'ten01',
      goal: 100_000,
      reward: { kind: 'percent', value: 1000 },
      label: '10% off',
      beforeText: '',
      afterText: '',
      discountId: null,
    },
  ]
  const rewards: CartRewards = {
    goal: 'amount',
    stacking: 'highest',
    showOnEmpty: true,
    autoGift: false,
    doneText: '',
    tiers,
  }

  it('each tier stops at the next tier; all stacking has no bound', () => {
    expect(tiers.map((t) => tierGoalBelow(rewards, t))).toEqual([100_000, null])
    expect(tiers.map((t) => tierGoalBelow({ ...rewards, stacking: 'all' }, t))).toEqual([
      null,
      null,
    ])
  })

  it('past the higher goal only the higher tier applies, and the bar calls the lower one superseded', () => {
    const rules = new Map(
      tiers.map((t) => [t.id, tierRule(t, 'amount', tierGoalBelow(rewards, t))]),
    )
    const cart = { lines: [line(P, 120_000)] }
    const ok = [...rules.values()].map((r) => evaluateDiscount(cart, r).ok)
    expect(ok).toEqual([false, true])
    const p = rewardProgress(cart.lines, rewards, rules, null)
    expect(p.tiers.map((t) => [t.reached, t.applied, t.superseded])).toEqual([
      [true, false, true],
      [true, true, false],
    ])
    const below = rewardProgress([line(P, 60_000)], rewards, rules, null)
    expect(below.tiers.map((t) => t.applied)).toEqual([true, false])
  })
})

describe('A/B versions', () => {
  const B = '00000000-0000-4000-8000-0000000000bb'
  const visitors = Array.from(
    { length: 2000 },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  )

  it('is sticky, splits near the traffic share, and leaves visitors without an id on A', () => {
    const arms = visitors.map((v) => drawerArm({ testId: B, visitorId: v, trafficPercent: 30 }))
    const again = visitors.map((v) => drawerArm({ testId: B, visitorId: v, trafficPercent: 30 }))
    expect(again).toEqual(arms)
    const share = arms.filter((a) => a === 'b').length / arms.length
    expect(share).toBeGreaterThan(0.25)
    expect(share).toBeLessThan(0.35)
    expect(drawerArm({ testId: B, visitorId: null, trafficPercent: 99 })).toBe('a')
    expect(
      drawerArm({ testId: B, visitorId: visitors[0] ?? '', trafficPercent: 99, bot: true }),
    ).toBe('a')
  })

  it('Version B keeps its look but every money offer is Version A’s', () => {
    const a = defaultCartDrawerConfig()
    a.rewards.tiers = [...(a.rewards.tiers ?? [])]
    a.upsells = {
      ...a.upsells,
      mode: 'manual',
      productIds: [P],
      discount: { method: 'percent', value: 500 },
    }
    const b = defaultCartDrawerConfig()
    b.settings = { ...b.settings, title: 'Your bag' }
    b.upsells = {
      ...b.upsells,
      mode: 'manual',
      productIds: [Q],
      discount: { method: 'fixed', value: 9_900 },
    }
    b.rewards = { ...b.rewards, goal: 'quantity' }
    const live = versionBLive(b, a)
    expect(live.settings.title).toBe('Your bag')
    expect(live.rewards.goal).toBe('amount')
    expect(live.upsells.discount).toEqual(a.upsells.discount)
    expect(live.upsells.productIds).toEqual([P])
    expect(live.productOffers).toBe(a.productOffers)
    expect(live.postPurchase).toBe(a.postPurchase)
  })
})
