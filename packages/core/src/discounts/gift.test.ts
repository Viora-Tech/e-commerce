/** SOURCE OF TRUTH: gift and "any item" upsell discount tests. WHAT a gift's goal leaves its own unit out, one unit per order, quantity goals; buy X get Y with buys = any item; the schema accepts both. WHY the Cart drawer's reward tiers and upsell discount ride on these, and checkout must charge what the drawer showed. No database. */
import { describe, expect, it } from 'vitest'
import { type DiscountCartLine, type DiscountRule, evaluateDiscount, goalMeasure } from './evaluate'
import { DiscountInputSchema } from './schemas'

const GIFT = '00000000-0000-4000-8000-0000000000a1'
const MOUSE = '00000000-0000-4000-8000-0000000000b1'
const PAD = '00000000-0000-4000-8000-0000000000c1'

const rule = (over: Partial<DiscountRule>): DiscountRule => ({
  id: 'd1',
  title: 'Free pad',
  kind: 'automatic',
  code: null,
  method: 'percent',
  value: 10_000,
  type: 'gift',
  minSubtotalPaise: 200_000,
  minQuantity: null,
  appliesTo: 'products',
  appliesToIds: [GIFT],
  usageLimit: null,
  usagePerCustomer: null,
  usedCount: 0,
  startsAt: null,
  endsAt: null,
  status: 'active',
  ...over,
})

const line = (productId: string, unitPricePaise: number, quantity = 1): DiscountCartLine => ({
  productId,
  quantity,
  unitPricePaise,
})

describe('gift discount', () => {
  it('gives the gift free once the rest of the cart meets the goal', () => {
    const cart = { lines: [line(MOUSE, 200_000), line(GIFT, 30_000)] }
    const r = evaluateDiscount(cart, rule({}))
    expect(r.ok && r.amountPaise).toBe(30_000)
  })

  it('never counts the gift towards its own goal', () => {
    const cart = { lines: [line(MOUSE, 170_000), line(GIFT, 30_000)] }
    expect(evaluateDiscount(cart, rule({}))).toMatchObject({ ok: false, reason: 'min_subtotal' })
    expect(goalMeasure(cart, rule({})).amountPaise).toBe(170_000)
  })

  it('gives one unit per order, the cheapest', () => {
    const cart = { lines: [line(MOUSE, 300_000), line(GIFT, 30_000, 3)] }
    const r = evaluateDiscount(cart, rule({}))
    expect(r.ok && r.amountPaise).toBe(30_000)
    // The other two gift units count towards the goal like any item.
    expect(goalMeasure(cart, rule({})).amountPaise).toBe(360_000)
  })

  it('is not applicable without the gift in the cart, though the goal is met', () => {
    const cart = { lines: [line(MOUSE, 250_000)] }
    expect(evaluateDiscount(cart, rule({}))).toMatchObject({
      ok: false,
      reason: 'no_eligible_items',
    })
    expect(goalMeasure(cart, rule({})).amountPaise).toBe(250_000)
  })

  it('measures a quantity goal without the gift unit', () => {
    const r = rule({ minSubtotalPaise: null, minQuantity: 3 })
    const two = { lines: [line(MOUSE, 1_000, 2), line(GIFT, 500)] }
    const three = { lines: [line(MOUSE, 1_000, 3), line(GIFT, 500)] }
    expect(evaluateDiscount(two, r)).toMatchObject({ ok: false, reason: 'min_quantity' })
    expect(evaluateDiscount(three, r).ok).toBe(true)
  })

  it('takes a fixed amount off the gift, never more than its price', () => {
    const cart = { lines: [line(MOUSE, 300_000), line(GIFT, 30_000)] }
    const r = evaluateDiscount(cart, rule({ method: 'fixed', value: 50_000 }))
    expect(r.ok && r.amountPaise).toBe(30_000)
  })
})

describe('buy X get Y with "any item" as X (the upsell discount)', () => {
  const upsell = rule({
    type: 'bxgy',
    method: 'percent',
    value: 1000,
    minSubtotalPaise: null,
    appliesTo: 'all',
    appliesToIds: [],
    bxgy: {
      buys: { kind: 'quantity', quantity: 1, amountPaise: 0, appliesTo: 'all', ids: [] },
      gets: { appliesTo: 'products', ids: [PAD], quantity: 1 },
      maxUsesPerOrder: null,
    },
  })

  it('takes 10% off the upsell when something else is in the cart', () => {
    const r = evaluateDiscount({ lines: [line(MOUSE, 200_000), line(PAD, 50_000)] }, upsell)
    expect(r.ok && r.amountPaise).toBe(5_000)
  })

  it('gives nothing for the upsell bought on its own', () => {
    expect(evaluateDiscount({ lines: [line(PAD, 50_000)] }, upsell).ok).toBe(false)
  })
})

describe('discount schema', () => {
  const base = {
    title: 'Free pad',
    kind: 'automatic' as const,
    method: 'percent' as const,
    value: 10_000,
    minSubtotalPaise: 200_000,
  }

  it('accepts a gift on a product and refuses one on the whole order', () => {
    expect(
      DiscountInputSchema.safeParse({
        ...base,
        type: 'gift',
        appliesTo: 'products',
        appliesToIds: [GIFT],
      }).success,
    ).toBe(true)
    expect(DiscountInputSchema.safeParse({ ...base, type: 'gift', appliesTo: 'all' }).success).toBe(
      false,
    )
  })

  it('accepts buys = any item, with no ids', () => {
    const bxgy = {
      buys: { kind: 'quantity', quantity: 1, amountPaise: 0, appliesTo: 'all', ids: [] },
      gets: { appliesTo: 'products', ids: [PAD], quantity: 1 },
      maxUsesPerOrder: null,
    }
    expect(
      DiscountInputSchema.safeParse({
        ...base,
        value: 1000,
        minSubtotalPaise: null,
        type: 'bxgy',
        bxgy,
      }).success,
    ).toBe(true)
  })
})
