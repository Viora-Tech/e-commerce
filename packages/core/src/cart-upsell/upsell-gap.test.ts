/** SOURCE OF TRUTH: "close the gap" upsell tests. WHAT the gap is the next amount tier's remaining paise (off, quantity goals and a reached bar give none), picks that close it come first nearest-first, pre-orders and short picks keep their order, the preview names the gap. WHY "Add ₹X more" must sit beside items near ₹X, and the setting must change nothing while off. No database. */
import type { DrawerLine, DrawerUpsell } from '@commerce/blocks/cart-upsell'
import { describe, expect, it } from 'vitest'
import { previewDrawerData } from './drawer-data'
import { tierRule } from './rewards'
import { type CartDrawerConfig, type CartRewardTier, defaultCartDrawerConfig } from './schemas'
import { cartGap, gapFirst, gapPool, upsellGap } from './upsell-gap'

const ship: CartRewardTier = {
  id: 'ship0001',
  goal: 99_900,
  reward: { kind: 'free_shipping' },
  label: 'Free shipping',
  beforeText: 'Add {remaining} more for {reward}',
  afterText: 'You unlocked {reward}',
  discountId: null,
}

const config = (closeGap: boolean, goal: 'amount' | 'quantity' = 'amount'): CartDrawerConfig => {
  const c = defaultCartDrawerConfig()
  return {
    ...c,
    rewards: { ...c.rewards, goal, tiers: [goal === 'amount' ? ship : { ...ship, goal: 3 }] },
    upsells: { ...c.upsells, closeGap, limit: 2 },
  }
}

const rulesOf = (c: CartDrawerConfig) =>
  new Map(c.rewards.tiers.map((t) => [t.id, tierRule(t, c.rewards.goal)]))

const card = (id: string, pricePaise: number, extra: Partial<DrawerUpsell['variants'][0]> = {}) =>
  ({
    productId: `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
    handle: id,
    title: id,
    imageUrl: null,
    compareAtPaise: null,
    variants: [{ id: `v${id}`, title: 'Default', pricePaise, available: true, ...extra }],
  }) satisfies DrawerUpsell

const drawerLine = (unitPricePaise: number): DrawerLine => ({
  id: 'l1',
  variantId: 'v-cart',
  productId: '00000000-0000-4000-8000-0000000000f1',
  handle: 'h',
  title: 't',
  variantTitle: null,
  imageUrl: null,
  quantity: 1,
  unitPricePaise,
  linePaise: unitPricePaise,
  compareAtPaise: null,
  available: 10,
  variants: [],
})

describe('cartGap', () => {
  it('is the next amount tier’s remaining paise', () => {
    const c = config(true)
    const lines = [{ productId: 'p', quantity: 1, unitPricePaise: 60_000 }]
    expect(cartGap(c, lines, rulesOf(c))).toEqual({
      remainingPaise: 39_900,
      reward: 'Free shipping',
    })
  })

  it('is none while off, on an empty cart, once reached, or on a quantity goal', () => {
    const lines = [{ productId: 'p', quantity: 1, unitPricePaise: 60_000 }]
    expect(cartGap(config(false), lines, rulesOf(config(false)))).toBeNull()
    expect(cartGap(config(true), [], rulesOf(config(true)))).toBeNull()
    const reached = [{ productId: 'p', quantity: 1, unitPricePaise: 120_000 }]
    expect(cartGap(config(true), reached, rulesOf(config(true)))).toBeNull()
    const q = config(true, 'quantity')
    expect(cartGap(q, lines, rulesOf(q))).toBeNull()
  })

  it('needs the rewards section on', () => {
    const c = config(true)
    const off = {
      ...c,
      sections: c.sections.map((s) => (s.key === 'rewards' ? { ...s, enabled: false } : s)),
    }
    const lines = [{ productId: 'p', quantity: 1, unitPricePaise: 60_000 }]
    expect(cartGap(off, lines, rulesOf(off))).toBeNull()
  })
})

describe('upsellGap', () => {
  it('reads only an amount goal with a next tier left', () => {
    const next = { label: 'Free shipping', remaining: 500 }
    expect(upsellGap({ closeGap: true }, { goal: 'amount', next } as never, true)).toEqual({
      remainingPaise: 500,
      reward: 'Free shipping',
    })
    expect(upsellGap({ closeGap: true }, { goal: 'amount', next: null }, true)).toBeNull()
    expect(upsellGap({ closeGap: true }, { goal: 'amount', next } as never, false)).toBeNull()
  })
})

describe('gapFirst', () => {
  it('puts picks that close the gap first, the nearest price first', () => {
    const out = gapFirst(
      [card('a', 10_000), card('b', 90_000), card('c', 45_000), card('d', 40_000)],
      40_000,
    )
    expect(out.map((u) => u.handle)).toEqual(['d', 'c', 'b', 'a'])
  })

  it('keeps the order of picks below the gap, and never moves a pre-order up', () => {
    const pre = card('p', 50_000, { preorder: { shipDate: null, note: null } })
    const out = gapFirst([card('a', 10_000), pre, card('b', 20_000)], 40_000)
    expect(out.map((u) => u.handle)).toEqual(['a', 'p', 'b'])
  })

  it('reads the price of the variant the card shows (the first in stock)', () => {
    const u: DrawerUpsell = {
      ...card('m', 10_000),
      variants: [
        { id: 'x', title: 'Big', pricePaise: 80_000, available: false },
        { id: 'y', title: 'Small', pricePaise: 10_000, available: true },
      ],
    }
    expect(gapFirst([card('a', 50_000), u], 40_000).map((x) => x.handle)).toEqual(['a', 'm'])
  })

  it('reads a bigger pool, never past 12', () => {
    expect(gapPool(2)).toBe(6)
    expect(gapPool(6)).toBe(12)
  })
})

describe('preview', () => {
  it('orders the picks for the gap and names it', () => {
    const c = config(true)
    const data = previewDrawerData(
      c,
      [drawerLine(60_000)],
      [card('a', 10_000), card('b', 90_000), card('c', 45_000)],
    )
    expect(data.upsells.map((u) => u.handle)).toEqual(['c', 'b'])
    expect(data.upsellGap).toEqual({ remainingPaise: 39_900, reward: 'Free shipping' })
  })

  it('changes nothing while off', () => {
    const data = previewDrawerData(
      config(false),
      [drawerLine(60_000)],
      [card('a', 10_000), card('b', 90_000), card('c', 45_000)],
    )
    expect(data.upsells.map((u) => u.handle)).toEqual(['a', 'b'])
    expect(data.upsellGap).toBeUndefined()
  })
})
