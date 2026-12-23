/** SOURCE OF TRUTH: Quantity breaks gifts and add-ons — WHAT: the tier a cart reached, the add-on's price and what each extra line becomes / WHY: owner answers 23 Dec 2026, the server prices these lines and must never give a gift it cannot cover */
import { describe, expect, it } from 'vitest'
import {
  addonOpen,
  addonUnitPrice,
  type ExtrasDeal,
  type ExtrasLine,
  nextGift,
  planDealExtras,
  reachedTier,
} from './extras'

const PAD = 'pad'
const SKATES = 'skates'
const REST = 'rest'

const deal = (over: Partial<ExtrasDeal> = {}): ExtrasDeal => ({
  id: 'd1',
  live: true,
  appliesTo: 'products',
  appliesToIds: [PAD],
  tiers: [
    { quantity: 1, method: 'percent', value: 0 },
    { quantity: 2, method: 'percent', value: 1000 },
    { quantity: 3, method: 'percent', value: 1500 },
  ],
  mode: 'per_product',
  gift: {
    enabled: true,
    tiers: [{ quantity: 3, productId: SKATES, count: 1 }],
    showLocked: true,
    line: '',
    tag: '',
  },
  addon: {
    enabled: true,
    items: [{ productId: REST, method: 'price', value: 29_900 }],
    fromQuantity: null,
    title: '',
    line: '',
    tag: '',
  },
  ...over,
})

const pads = (quantity: number): ExtrasLine => ({
  id: 'l-pad',
  variantId: 'v-pad',
  productId: PAD,
  quantity,
  unitPricePaise: 249_900,
  listPricePaise: 249_900,
  extra: null,
  freeStock: 50,
})

const gift = (over: Partial<ExtrasLine> = {}): ExtrasLine => ({
  id: 'l-gift',
  variantId: 'v-skates-black',
  productId: SKATES,
  quantity: 1,
  unitPricePaise: 49_900,
  listPricePaise: 49_900,
  extra: { dealId: 'd1', kind: 'gift' },
  freeStock: 10,
  ...over,
})

const addon = (over: Partial<ExtrasLine> = {}): ExtrasLine => ({
  id: 'l-rest',
  variantId: 'v-rest',
  productId: REST,
  quantity: 1,
  unitPricePaise: 54_900,
  listPricePaise: 54_900,
  extra: { dealId: 'd1', kind: 'addon' },
  freeStock: 5,
  ...over,
})

const plan = (lines: ExtrasLine[], d = deal(), picks = [] as const) =>
  planDealExtras({ lines, deals: new Map([[d.id, d]]), picks, giftVariants: [] })

describe('reachedTier', () => {
  it('counts the deal items only and gives the biggest tier met', () => {
    expect(reachedTier([pads(2)], deal())).toBe(2)
    expect(reachedTier([pads(5)], deal())).toBe(3)
    expect(reachedTier([], deal())).toBe(0)
  })
})

describe('add-on price', () => {
  it('prices by a set price, a percent or an amount, never above the list price', () => {
    expect(addonUnitPrice({ method: 'price', value: 29_900 }, 54_900)).toBe(29_900)
    expect(addonUnitPrice({ method: 'price', value: 99_900 }, 54_900)).toBe(54_900)
    expect(addonUnitPrice({ method: 'percent', value: 2000 }, 50_000)).toBe(40_000)
    expect(addonUnitPrice({ method: 'fixed', value: 99_900 }, 54_900)).toBe(0)
  })

  it('opens from the tier the merchant chose', () => {
    expect(addonOpen(deal().addon, 1)).toBe(true)
    const from2 = { ...(deal().addon as NonNullable<ExtrasDeal['addon']>), fromQuantity: 2 }
    expect(addonOpen(from2, 1)).toBe(false)
    expect(addonOpen(from2, 2)).toBe(true)
  })
})

describe('planDealExtras', () => {
  it('keeps the gift at ₹0 at its tier, with the tier quantity', () => {
    expect(plan([pads(3), gift({ quantity: 4 })])).toEqual([
      { kind: 'keep', lineId: 'l-gift', unitPricePaise: 0, quantity: 1 },
    ])
  })

  it('drops the gift below its tier (the note then asks for more)', () => {
    expect(plan([pads(2), gift()])).toEqual([{ kind: 'drop', lineId: 'l-gift' }])
    expect(nextGift(deal().gift, 2, 2)).toMatchObject({ needed: 1, quantity: 3 })
  })

  it('never gives a gift the stock cannot cover', () => {
    expect(plan([pads(3), gift({ freeStock: 0 })])).toEqual([{ kind: 'drop', lineId: 'l-gift' }])
  })

  it('drops a gift of another product, a second gift line and a gift of a paused deal', () => {
    expect(plan([pads(3), gift({ productId: REST })])).toEqual([{ kind: 'drop', lineId: 'l-gift' }])
    expect(plan([pads(3), gift(), gift({ id: 'l-gift-2' })])).toEqual([
      { kind: 'keep', lineId: 'l-gift', unitPricePaise: 0, quantity: 1 },
      { kind: 'drop', lineId: 'l-gift-2' },
    ])
    expect(plan([pads(3), gift()], deal({ live: false }))).toEqual([
      { kind: 'drop', lineId: 'l-gift' },
    ])
  })

  it('prices the add-on on the server, one unit, and never counts it toward the tier', () => {
    // A pad bought as an add-on would still not lift 2 pads to the 3-pad gift.
    const padAddon = deal({
      addon: { ...(deal().addon as NonNullable<ExtrasDeal['addon']>), items: [] },
    })
    expect(reachedTier([pads(2)], padAddon)).toBe(2)
    expect(plan([pads(2), addon({ quantity: 3, unitPricePaise: 1 })])).toEqual([
      { kind: 'keep', lineId: 'l-rest', unitPricePaise: 29_900, quantity: 1 },
    ])
  })

  it('drops an add-on with no deal items left, or one the deal no longer offers', () => {
    expect(plan([addon()])).toEqual([{ kind: 'drop', lineId: 'l-rest' }])
    const none = deal({ addon: null })
    expect(plan([pads(2), addon()], none)).toEqual([{ kind: 'drop', lineId: 'l-rest' }])
  })

  it('is idempotent: a fixed cart plans the same keep again', () => {
    const first = plan([pads(3), gift(), addon()])
    const fixed = [pads(3), gift({ unitPricePaise: 0 }), addon({ unitPricePaise: 29_900 })]
    expect(plan(fixed)).toEqual(first)
  })

  it('brings a gift back as picked once the tier is met again, unless it was removed', () => {
    const d = deal()
    const giftVariants = [
      { id: 'v-skates-white', productId: SKATES, freeStock: 3 },
      { id: 'v-skates-black', productId: SKATES, freeStock: 0 },
    ]
    const run = (removed: boolean, variantId: string) =>
      planDealExtras({
        lines: [pads(3)],
        deals: new Map([[d.id, d]]),
        picks: [{ dealId: 'd1', variantId, removed }],
        giftVariants,
      })
    expect(run(false, 'v-skates-white')).toEqual([
      { kind: 'add', dealId: 'd1', variantId: 'v-skates-white', quantity: 1 },
    ])
    // The picked colour sold out: no other colour in its place.
    expect(run(false, 'v-skates-black')).toEqual([])
    expect(run(true, 'v-skates-white')).toEqual([])
  })
})
