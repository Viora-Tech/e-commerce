import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  designMode: null as string | null,
  own: null as { status: string; lines: unknown[] } | null,
  reads: 0,
}))
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers(state.designMode ? { 'x-theme-design-mode': state.designMode } : {}),
}))
vi.mock('./request-cart', () => ({ requestCart: async () => state.own }))
vi.mock('./store-context', () => ({
  inStore: async () => {
    state.reads += 1
    return { id: 'sample' }
  },
}))

import { editorSampleCart, isSampleLine, sampleCartOf } from './editor-sample-cart'

const productWith = (n: number, over: { imageUrl?: string | null; available?: boolean } = {}) => ({
  productId: `p${n}`,
  handle: `product-${n}`,
  title: `Product ${n}`,
  imageUrl: over.imageUrl === undefined ? `/p${n}.jpg` : over.imageUrl,
  compareAtPaise: null,
  variants: [
    { id: `v${n}-out`, title: 'Red', pricePaise: 100, available: false },
    { id: `v${n}`, title: 'Blue', pricePaise: n * 1000, available: over.available !== false },
  ],
})

describe('the theme editor sample cart', () => {
  beforeEach(() => {
    state.designMode = null
    state.own = null
    state.reads = 0
  })

  it('is never there outside the canvas, and reads nothing', async () => {
    expect(await editorSampleCart('s')).toBeNull()
    expect(state.reads).toBe(0)
  })

  it('shows in the canvas only while the cart is empty', async () => {
    state.designMode = '1'
    expect(await editorSampleCart('s')).not.toBeNull()
    state.own = { status: 'open', lines: [] }
    expect(await editorSampleCart('s')).not.toBeNull()
    state.own = { status: 'open', lines: [{}] }
    expect(await editorSampleCart('s')).toBeNull()
  })

  it('holds up to three products, in stock first, then those with a picture', () => {
    const cart = sampleCartOf([
      productWith(1, { imageUrl: null }),
      productWith(2, { available: false }),
      productWith(3),
      productWith(4),
      productWith(5),
    ])
    expect(cart?.lines.map((l) => l.variantId)).toEqual(['v3', 'v4', 'v5'])
    expect(cart?.subtotalPaise).toBe(12_000)
    expect(cart?.itemCount).toBe(3)
    expect(cart?.lines.every((l) => isSampleLine(l.id))).toBe(true)
  })

  it('uses sold out products when there is nothing else, and stays empty without any', () => {
    expect(sampleCartOf([])).toBeNull()
    const soldOut = sampleCartOf([productWith(1, { available: false }), productWith(2)])
    expect(soldOut?.lines.map((l) => l.productId)).toEqual(['p2', 'p1'])
  })
})
