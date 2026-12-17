/** SOURCE OF TRUTH: quantity tiers in the discount engine — WHAT: which tier a cart reaches and how it meets other discounts / WHY: the product page, cart, checkout and order all price from this */
import { describe, expect, it } from 'vitest'
import { combineDiscounts } from './combine'
import {
  type DiscountCart,
  type DiscountContext,
  type DiscountOutcome,
  type DiscountRule,
  evaluateDiscount,
} from './evaluate'
import { tieredParts, tierNudges, usageTiers } from './tiers'

const STACKS = { products: true, order: true, shipping: true }
const now = new Date('2026-12-17T10:00:00Z')

const deal = (over: Partial<DiscountRule> = {}): DiscountRule => ({
  id: 'deal',
  title: 'Bundle & save',
  kind: 'automatic',
  code: null,
  type: 'products',
  method: 'percent',
  value: 0,
  minSubtotalPaise: null,
  appliesTo: 'products',
  appliesToIds: ['pad'],
  tiers: [
    { quantity: 1, method: 'percent', value: 0 },
    { quantity: 2, method: 'percent', value: 1000 },
    { quantity: 3, method: 'percent', value: 1500 },
  ],
  tierCountMode: 'per_product',
  combinesWith: STACKS,
  usageLimit: null,
  usagePerCustomer: null,
  usedCount: 0,
  startsAt: null,
  endsAt: null,
  status: 'active',
  ...over,
})

const pads = (quantity: number, productId = 'pad', unitPricePaise = 249_900) => ({
  productId,
  quantity,
  unitPricePaise,
})
const cartOf = (...lines: ReturnType<typeof pads>[]): DiscountCart => ({
  lines,
  shippingPaise: 9_900,
})
const off = (cart: DiscountCart, d: DiscountRule) => {
  const r = evaluateDiscount(cart, d, { now })
  return r.ok ? r.amountPaise : r.reason
}
const combined = (cart: DiscountCart, rules: DiscountRule[], code: DiscountRule | null = null) => {
  const ctx = new Map<string, DiscountContext>(rules.map((r) => [r.id, { now }]))
  const run = (r: DiscountRule) => evaluateDiscount(cart, r, { now })
  const ok = (o: DiscountOutcome) => (o.ok ? [o] : [])
  return combineDiscounts(
    cart,
    code ? (ok(run(code))[0] ?? null) : null,
    rules.flatMap((r) => ok(run(r))),
    ctx,
  )
}

describe('a discount with quantity tiers', () => {
  it('prices the Figma example: 2 pads at 10% off are Rs. 4,498', () => {
    expect(4_998_00 - Number(off(cartOf(pads(2)), deal()))).toBe(449_800)
  })

  it('gives nothing below the first tier that saves', () => {
    expect(off(cartOf(pads(1)), deal())).toBe('min_quantity')
  })

  it('gives every item the highest tier reached (volume pricing)', () => {
    // 5 x 2,499 = 12,495; 15% is 1,874.25, to the whole rupee.
    expect(off(cartOf(pads(5)), deal())).toBe(187_400)
  })

  it('mixes the variants of one product, on separate lines', () => {
    expect(off(cartOf(pads(1), pads(1, 'pad', 259_900)), deal())).toBe(51_000)
  })

  it('counts each product on its own, or the deal together when the merchant says so', () => {
    const both = { appliesToIds: ['pad', 'mouse'] }
    const cart = cartOf(pads(1), pads(1, 'mouse'))
    expect(off(cart, deal(both))).toBe('min_quantity')
    expect(off(cart, deal({ ...both, tierCountMode: 'together' }))).toBe(50_000)
  })

  it('takes an amount off each item, never more than the item costs', () => {
    const tiers = [{ quantity: 2, method: 'fixed' as const, value: 10_000 }]
    expect(off(cartOf(pads(3)), deal({ tiers }))).toBe(30_000)
    expect(off(cartOf(pads(2, 'pad', 6_000)), deal({ tiers }))).toBe(12_000)
  })

  it('sells the set at its price, and more items at the same price each', () => {
    const tiers = [{ quantity: 3, method: 'price' as const, value: 600_000 }]
    expect(off(cartOf(pads(3)), deal({ tiers }))).toBe(749_700 - 600_000)
    expect(off(cartOf(pads(4)), deal({ tiers }))).toBe(999_600 - 800_000)
    // A set price above the normal one never charges more.
    const dear = [{ quantity: 2, method: 'price' as const, value: 900_000 }]
    expect(off(cartOf(pads(2)), deal({ tiers: dear }))).toBe('min_quantity')
  })

  it('covers the whole shop when the deal does', () => {
    expect(off(cartOf(pads(2, 'anything')), deal({ appliesTo: 'all', appliesToIds: [] }))).toBe(
      50_000,
    )
  })

  it('stops when paused or past its end', () => {
    expect(off(cartOf(pads(2)), deal({ status: 'disabled' }))).toBe('disabled')
    expect(off(cartOf(pads(2)), deal({ endsAt: new Date('2026-12-16T00:00:00Z') }))).toBe('expired')
  })
})

describe('deals beside other discounts', () => {
  const mouse = deal({ id: 'mouse', title: 'Two mice', appliesToIds: ['mouse'] })
  const cart = cartOf(pads(2), pads(2, 'mouse'))

  it('honours every product page: deals on different products both apply', () => {
    const r = combined(cart, [deal(), mouse])
    expect(r?.amountPaise).toBe(100_000)
    expect(tieredParts(r).map((p) => p.label)).toEqual(['Bundle & save', 'Two mice'])
  })

  it('applies one deal per product, the better one, when two overlap', () => {
    const better = deal({ id: 'b', tiers: [{ quantity: 2, method: 'percent', value: 2000 }] })
    expect(combined(cartOf(pads(2)), [deal(), better])?.discount.id).toBe('b')
  })

  it('gives way to a product discount worth more than all the deals, and wins over a smaller one', () => {
    const flat = (value: number) =>
      deal({ id: 'flat', tiers: null, value, appliesToIds: ['pad', 'mouse'] })
    expect(combined(cart, [deal(), mouse, flat(2000)])?.discount.id).toBe('flat')
    expect(combined(cart, [deal(), mouse, flat(700)])?.amountPaise).toBe(100_000)
  })

  it('stacks with an order code, which works on what the deal left', () => {
    const code = deal({
      id: 'c',
      kind: 'code',
      code: 'TEN',
      type: 'order',
      appliesTo: 'all',
      appliesToIds: [],
      tiers: null,
      value: 1000,
    })
    const r = combined(cartOf(pads(2)), [deal()], code)
    expect(r?.amountPaise).toBe(50_000 + 45_000)
  })
})

describe('the nudge and what an order keeps', () => {
  const nudges = (cart: DiscountCart, rules: DiscountRule[]) =>
    tierNudges(
      cart,
      combined(cart, rules),
      rules.filter((r) => r.tiers).map((r) => evaluateDiscount(cart, r, { now })),
    )

  it('says what one more saves, before and after the first tier', () => {
    expect(nudges(cartOf(pads(1)), [deal()])).toMatchObject([{ needed: 1, amountPaise: 50_000 }])
    expect(nudges(cartOf(pads(2)), [deal()])).toMatchObject([{ needed: 1, amountPaise: 112_500 }])
    expect(nudges(cartOf(pads(3)), [deal()])).toEqual([])
  })

  it('stays quiet when another product discount is the one that applies', () => {
    const flat = deal({ id: 'flat', tiers: null, value: 2000 })
    expect(nudges(cartOf(pads(2)), [deal(), flat])).toEqual([])
  })

  it('keeps the tier on the order', () => {
    const [part] = tieredParts(combined(cartOf(pads(2)), [deal()]))
    expect(part && usageTiers(part)).toEqual([
      { productIds: ['pad'], items: 2, tierQuantity: 2, grossPaise: 499_800, amountPaise: 50_000 },
    ])
  })
})
