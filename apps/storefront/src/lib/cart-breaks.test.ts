import type { CartLineView, TierNudge, tieredParts } from '@commerce/core'
import { describe, expect, it } from 'vitest'
import { cartLineBreaks, cartNudge } from './cart-breaks'

const line = (over: Partial<CartLineView>) =>
  ({
    id: 'a',
    productId: 'pad',
    productTitle: 'Pad',
    quantity: 1,
    linePaise: 249_900,
    available: 10,
    preorder: null,
    ...over,
  }) as CartLineView

const parts = (amountPaise: number) =>
  [
    {
      tierGroups: [
        {
          productIds: ['pad'],
          items: 3,
          amountPaise,
          tier: { quantity: 3, method: 'percent', value: 1_500 },
        },
      ],
    },
  ] as unknown as ReturnType<typeof tieredParts>

describe('a deal’s saving on the cart’s lines', () => {
  it('splits across the lines and adds back up to the discount', () => {
    const lines = [line({ linePaise: 499_800, quantity: 2 }), line({ id: 'b', linePaise: 199_900 })]
    const out = cartLineBreaks([...lines, line({ id: 'c', productId: 'mouse' })], parts(104_955))
    expect(Object.keys(out)).toEqual(['a', 'b'])
    expect((out.a?.savedPaise ?? 0) + (out.b?.savedPaise ?? 0)).toBe(104_955)
    expect(out.a).toMatchObject({ items: 3, percent: 15, groupSavedPaise: 104_955 })
  })
})

describe('a whole-rupee saving', () => {
  it('stays in whole rupees on every line', () => {
    const lines = [
      line({ linePaise: 369_900 }),
      line({ id: 'b', linePaise: 1_109_700, quantity: 3 }),
    ]
    const out = cartLineBreaks(lines, parts(221_900))
    expect([out.a?.savedPaise, out.b?.savedPaise]).toEqual([55_500, 166_400])
  })
})

describe('the cart’s nudge', () => {
  const nudge = {
    productIds: ['pad'],
    needed: 2,
    amountPaise: 112_500,
    tier: { quantity: 3, method: 'percent', value: 1_500 },
  } as unknown as TierNudge

  it('names the product and the saving', () => {
    expect(cartNudge([line({})], [nudge])).toEqual({
      needed: 2,
      product: 'Pad',
      percent: 15,
      amountPaise: 112_500,
    })
  })

  it('stays quiet when there is not enough stock for the next tier', () => {
    expect(cartNudge([line({ available: 2 })], [nudge])).toBeNull()
  })
})
