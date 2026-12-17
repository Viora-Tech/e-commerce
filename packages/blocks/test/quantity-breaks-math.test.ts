import { describe, expect, it } from 'vitest'
import {
  breakLines,
  itemPicks,
  overStock,
  stockLeft,
  tierLine,
  tierPrice,
  withOption,
} from '../src/components/quantity-breaks/break-math'
import type {
  BreakProduct,
  BreakTier,
  BreakVariant,
} from '../src/components/quantity-breaks/break-types'

const variant = (
  id: string,
  options: string[],
  over: Partial<BreakVariant> = {},
): BreakVariant => ({
  id,
  title: id,
  pricePaise: 249_900,
  cap: null,
  purchasable: true,
  optionValueIds: options,
  ...over,
})
const XL_BLACK = variant('xl-black', ['xl', 'black'])
const XL_RED = variant('xl-red', ['xl', 'red'], { cap: 1 })
const L_BLACK = variant('l-black', ['l', 'black'], { pricePaise: 199_900 })
const L_RED = variant('l-red', ['l', 'red'], { purchasable: false, cap: 0 })
const PAD: BreakProduct = {
  id: 'pad',
  title: 'Pad',
  options: [
    { id: 'size', name: 'Size', values: ['xl', 'l'].map((id) => ({ id, value: id })) },
    { id: 'colour', name: 'Colour', values: ['black', 'red'].map((id) => ({ id, value: id })) },
  ],
  variants: [XL_BLACK, XL_RED, L_BLACK, L_RED],
}
const tier = (quantity: number, over: Partial<BreakTier> = {}): BreakTier => ({
  quantity,
  method: 'percent',
  value: 1_000,
  name: '',
  label: '',
  badge: '',
  ...over,
})

describe('a tier card’s price', () => {
  it('is the design’s: 2 pads at 10% off', () => {
    expect(tierPrice('pad', tier(2), [XL_BLACK, XL_BLACK])).toEqual({
      grossPaise: 499_800,
      savedPaise: 50_000,
      totalPaise: 449_800,
      eachPaise: 224_900,
      percent: 10,
    })
  })

  it('has no price per item when the items cost different amounts', () => {
    expect(tierPrice('pad', tier(2), [XL_BLACK, L_BLACK]).eachPaise).toBeNull()
  })

  it('never costs more than the usual price, whatever the set price says', () => {
    const p = tierPrice('pad', tier(2, { method: 'price', value: 900_000 }), [XL_BLACK, XL_BLACK])
    expect(p).toMatchObject({ savedPaise: 0, totalPaise: 499_800 })
  })
})

describe('the items of a tier', () => {
  it('start on the page’s variant and move on when it runs out', () => {
    expect(itemPicks(PAD, 2, XL_RED, {}).map((v) => v.id)).toEqual(['xl-red', 'xl-black'])
  })

  it('keep what the shopper chose, and join the same variant on one line', () => {
    const picks = itemPicks(PAD, 3, XL_BLACK, { 1: 'l-black' })
    expect(breakLines(picks)).toEqual([
      { variantId: 'xl-black', quantity: 2 },
      { variantId: 'l-black', quantity: 1 },
    ])
  })

  it('flag a variant picked more often than there are', () => {
    expect(overStock([XL_RED, XL_RED])?.id).toBe('xl-red')
    expect(overStock([XL_RED, XL_BLACK])).toBeNull()
  })

  it('count only what can be bought towards the stock left', () => {
    const few = { ...PAD, variants: [{ ...XL_BLACK, cap: 2 }, XL_RED, L_RED] }
    expect(stockLeft(few, true, XL_RED)).toBe(3)
    expect(stockLeft(few, false, XL_RED)).toBe(1)
    expect(stockLeft(PAD, true, XL_RED)).toBeNull()
  })

  it('never land on a combination that cannot be bought', () => {
    expect(withOption(PAD, XL_RED, 'size', 'l')?.id).toBe('l-black')
    expect(withOption(PAD, XL_BLACK, 'colour', 'red')?.id).toBe('xl-red')
  })
})

describe('the line under a tier’s name', () => {
  const youSave = (s: string) => `you save ${s}`
  it('says each price and the saving', () => {
    expect(tierLine('', 'Rs. 2,249 each', 'Rs. 500', youSave)).toBe(
      'Rs. 2,249 each · you save Rs. 500',
    )
    expect(tierLine('', null, 'Rs. 500', youSave)).toBe('You save Rs. 500')
  })

  it('uses the merchant’s words, with the saving in them', () => {
    expect(tierLine('Keep {saved}', 'Rs. 2,249 each', 'Rs. 500', youSave)).toBe(
      'Rs. 2,249 each · keep Rs. 500',
    )
    expect(tierLine('Standard price', 'Rs. 2,499 each', null, youSave)).toBe('Standard price')
  })
})
