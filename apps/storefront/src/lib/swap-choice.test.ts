import type { SwapVariant } from '@commerce/core'
import { describe, expect, it } from 'vitest'
import { canSwapTo, pickedVariant, swapButtons } from './swap-choice'

const variant = (size: string, colour: string, free: number, current = false): SwapVariant => ({
  variantId: `${size}-${colour}`,
  title: `${size} / ${colour}`,
  values: [size, colour],
  free,
  soldOut: free === 0,
  current,
})
const variants = [
  variant('M', 'Navy', 4, true),
  variant('L', 'Navy', 2),
  variant('XL', 'Navy', 0),
  variant('M', 'Maroon', 1),
  variant('L', 'Maroon', 0),
]
const none = new Set<string>()

describe('choosing what to swap to', () => {
  it('marks the size the customer has and the sold-out ones', () => {
    expect(swapButtons(variants, ['M', 'Navy'], 0, none)).toEqual([
      { value: 'M', picked: false, current: true, gone: false },
      { value: 'L', picked: false, current: false, gone: false },
      { value: 'XL', picked: false, current: false, gone: true },
    ])
  })

  it('judges a size by the colour picked with it', () => {
    const sizes = swapButtons(variants, ['M', 'Maroon'], 0, none)
    expect(sizes.map((s) => [s.value, s.gone, s.picked])).toEqual([
      ['M', false, true],
      ['L', true, false],
      ['XL', true, false],
    ])
  })

  it('never offers the same item, a sold-out one, or one that just went', () => {
    const l = pickedVariant(variants, ['L', 'Navy'])
    expect(canSwapTo(l, none)).toBe(true)
    expect(canSwapTo(l, new Set(['L-Navy']))).toBe(false)
    expect(canSwapTo(pickedVariant(variants, ['M', 'Navy']), none)).toBe(false)
    expect(canSwapTo(pickedVariant(variants, ['XL', 'Navy']), none)).toBe(false)
    expect(canSwapTo(pickedVariant(variants, ['XL', 'Maroon']), none)).toBe(false)
  })
})
