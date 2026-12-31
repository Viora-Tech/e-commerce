/** SOURCE OF TRUTH: automatic free gift tests. WHAT a reached gift goes in once, a gift the drawer put in leaves when the tier is lost, the shopper's own gift and a removed one are left alone, the memory cookie parses safely, the gift line is marked only while its discount applies, the gift line is free at checkout prices. WHY the drawer must never charge for a "free" gift nor take out what the shopper chose. No database. */
import type { DrawerData, DrawerLine } from '@commerce/blocks/cart-upsell'
import { describe, expect, it } from 'vitest'
import {
  type GiftTierState,
  giftTierStates,
  markGiftLines,
  parseGiftMemory,
  planGiftSync,
} from './auto-gift'
import { previewDrawerData } from './drawer-data'
import { type CartDrawerConfig, type CartRewardTier, defaultCartDrawerConfig } from './schemas'

const GIFT = '00000000-0000-4000-8000-0000000000a1'
const GIFT_V = '00000000-0000-4000-8000-0000000000a2'
const MOUSE = '00000000-0000-4000-8000-0000000000b1'

const giftTier: CartRewardTier = {
  id: 'gift0001',
  goal: 200_000,
  reward: { kind: 'gift', productId: GIFT, variantId: GIFT_V, title: 'Pad' },
  label: 'Free pad',
  beforeText: 'Add {remaining} more for {reward}',
  afterText: 'You unlocked {reward}',
  discountId: null,
}

const config = (autoGift: boolean): CartDrawerConfig => {
  const c = defaultCartDrawerConfig()
  return { ...c, rewards: { ...c.rewards, autoGift, tiers: [giftTier] } }
}

const line = (productId: string, unitPricePaise: number, quantity = 1): DrawerLine => ({
  id: `l-${productId}`,
  variantId: productId === GIFT ? GIFT_V : `v-${productId}`,
  productId,
  handle: 'h',
  title: 't',
  variantTitle: null,
  imageUrl: null,
  quantity,
  unitPricePaise,
  linePaise: unitPricePaise * quantity,
  compareAtPaise: null,
  available: 10,
  variants: [],
})

const earned: GiftTierState = { productId: GIFT, variantId: GIFT_V, earned: true }
const lost: GiftTierState = { ...earned, earned: false }
const empty = { added: [], declined: [] }

describe('planGiftSync', () => {
  it('adds a reached gift once and remembers it', () => {
    const plan = planGiftSync([earned], [line(MOUSE, 250_000)], empty)
    expect(plan.add).toEqual([{ productId: GIFT, variantId: GIFT_V }])
    expect(plan.memory.added).toEqual([GIFT])
    expect(plan.changed).toBe(true)
    const again = planGiftSync([earned], [line(MOUSE, 250_000), line(GIFT, 50_000)], plan.memory)
    expect(again.add).toEqual([])
    expect(again.set).toEqual([])
    expect(again.changed).toBe(false)
  })

  it('takes out the gift it added when the tier is lost', () => {
    const plan = planGiftSync([lost], [line(MOUSE, 90_000), line(GIFT, 50_000)], {
      added: [GIFT],
      declined: [],
    })
    expect(plan.set).toEqual([{ lineId: `l-${GIFT}`, quantity: 0 }])
    expect(plan.memory.added).toEqual([])
  })

  it('leaves a gift the shopper added themselves', () => {
    const plan = planGiftSync([lost], [line(MOUSE, 90_000), line(GIFT, 50_000)], empty)
    expect(plan.set).toEqual([])
    expect(plan.add).toEqual([])
  })

  it('never adds again once the shopper took it out', () => {
    const removed = planGiftSync([earned], [line(MOUSE, 250_000)], { added: [GIFT], declined: [] })
    expect(removed.add).toEqual([])
    expect(removed.memory).toEqual({ added: [], declined: [GIFT] })
    expect(planGiftSync([earned], [line(MOUSE, 250_000)], removed.memory).add).toEqual([])
  })

  it('only takes one unit off a line of several', () => {
    const plan = planGiftSync([lost], [line(GIFT, 50_000, 3)], { added: [GIFT], declined: [] })
    expect(plan.set).toEqual([{ lineId: `l-${GIFT}`, quantity: 2 }])
  })
})

describe('parseGiftMemory', () => {
  it('reads our cookie and drops anything else', () => {
    expect(parseGiftMemory(JSON.stringify({ added: [GIFT], declined: [] }))).toEqual({
      added: [GIFT],
      declined: [],
    })
    expect(parseGiftMemory('not json')).toEqual(empty)
    expect(parseGiftMemory(JSON.stringify({ added: ['x'] }))).toEqual(empty)
    expect(parseGiftMemory(undefined)).toEqual(empty)
  })
})

describe('gift tiers and lines', () => {
  it('reads nothing while off', () => {
    const data = previewDrawerData(config(false), [line(MOUSE, 250_000)], [])
    expect(giftTierStates(config(false), data)).toEqual([])
  })

  it('reads the reached gift tier from the bar', () => {
    const c = config(true)
    const reached = previewDrawerData(c, [line(MOUSE, 250_000)], [])
    expect(giftTierStates(c, reached)).toEqual([earned])
    const below = previewDrawerData(c, [line(MOUSE, 90_000)], [])
    expect(giftTierStates(c, below)).toEqual([lost])
  })

  it('marks the gift line free only while its discount takes it off', () => {
    const c = config(true)
    const data = previewDrawerData(c, [line(MOUSE, 250_000), line(GIFT, 50_000)], [])
    // The gift's own discount takes the gift's price off: the line really is free.
    expect(data.discountPaise).toBe(50_000)
    const marked = markGiftLines(c, data)
    expect(marked.lines.find((l) => l.productId === GIFT)?.gift).toBe(true)
    expect(marked.lines.find((l) => l.productId === MOUSE)?.gift).toBeUndefined()
    const below = previewDrawerData(c, [line(MOUSE, 90_000), line(GIFT, 50_000)], [])
    expect(markGiftLines(c, below).lines.some((l) => l.gift)).toBe(false)
    expect(markGiftLines(config(false), data)).toBe(data as DrawerData)
  })
})
