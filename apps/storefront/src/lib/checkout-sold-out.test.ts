import { describe, expect, it } from 'vitest'
import { checkoutSoldOutContent as copy } from '@/data/checkout-sold-out'
import { checkoutSoldOutContentHi } from '@/data/hi/checkout-sold-out'
import { openProblem, soldOutLines } from './checkout-sold-out'
import { soldOutResult } from './checkout-sold-out-result'

const line = (over = {}) => ({
  variantId: 'v1',
  productTitle: 'Micro Bungee ES',
  quantity: 2,
  available: 0,
  preorder: false,
  giftCard: false,
  ...over,
})

describe('soldOutResult', () => {
  it('names the item that sold out', () => {
    expect(soldOutResult('v1', [line()])).toEqual({
      error: copy.gone('Micro Bungee ES'),
      soldOut: 'v1',
    })
    expect(soldOutResult('v1', [line()], 'hi')).toMatchObject({
      error: checkoutSoldOutContentHi.gone?.('Micro Bungee ES'),
    })
  })

  it('says how many are left when fewer than ordered', () => {
    expect(soldOutResult('v1', [line({ available: 1 })])).toMatchObject({
      error: copy.fewer('Micro Bungee ES', 1),
    })
  })

  it('keeps to a general message for an item inside a set', () => {
    expect(soldOutResult('part', [line()])).toEqual({ error: copy.unknown })
  })
})

describe('soldOutLines', () => {
  const ended = line({ variantId: 'pre', preorder: true })

  it('leaves a pre-order alone until Pay was stopped on it', () => {
    expect(soldOutLines([line(), ended], null).map((l) => l.variantId)).toEqual(['v1'])
    expect(soldOutLines([ended], { error: 'x', soldOut: 'pre' })).toEqual([ended])
  })

  it('never counts a gift card or an item with stock', () => {
    expect(soldOutLines([line({ giftCard: true }), line({ available: 1 })], null)).toEqual([])
  })
})

describe('openProblem', () => {
  const stopped = { error: 'x', soldOut: 'v1' }

  it('drops the message once the item is removed, and keeps every other one', () => {
    expect(openProblem(stopped, [line()])).toBe(stopped)
    expect(openProblem(stopped, [])).toBeNull()
    expect(openProblem('Pick shipping', [])).toBe('Pick shipping')
    expect(openProblem({ error: 'y' }, [])).toEqual({ error: 'y' })
  })
})
