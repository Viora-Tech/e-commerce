import type { LiquidDataSource, LiquidProductData, MarketPricing } from '@commerce/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * One store's markets share the products a theme reads, kept in rupees: each must still get its
 * own currency and its own catalog's products, whichever market was drawn first.
 */

const kept = new Map<string, unknown>()
vi.mock('./store-cache', () => ({
  CACHE_TTL_MS: 1,
  cachedForStore: async (storeId: string, key: string, load: () => Promise<unknown>) => {
    const full = `${storeId}|${key}`
    if (!kept.has(full)) kept.set(full, await load())
    return kept.get(full)
  },
  peekForStore: async (storeId: string, key: string) => kept.get(`${storeId}|${key}`),
  rememberForStore: async (storeId: string, key: string, value: unknown) => {
    kept.set(`${storeId}|${key}`, value)
  },
}))

const { cachedLiquidData } = await import('./liquid-data-cache')

const mouse = {
  id: 'p1',
  handle: 'mouse',
  title: 'Mouse',
  variants: [
    { id: 'v1', price: 100_000, compareAtPrice: 120_000, available: true, inventoryQuantity: 3 },
    { id: 'v2', price: 0, compareAtPrice: null, available: false, inventoryQuantity: 0 },
  ],
} as unknown as LiquidProductData

const usd: MarketPricing = { currency: 'USD', rate: 0.01, adjustmentBp: 0, rounding: 'none' }
const aed: MarketPricing = { currency: 'AED', rate: 0.04, adjustmentBp: 0, rounding: 'none' }

const loads = vi.fn()
/** A source that answers in rupees and notes each read that reached the database. */
const rupees = (list: LiquidProductData[] = [mouse]) =>
  ({
    product: async (h: string) => {
      loads(`product ${h}`)
      return list.find((p) => p.handle === h) ?? null
    },
    products: async (hs: string[]) => {
      loads(`products ${hs}`)
      return new Map(list.filter((p) => hs.includes(p.handle)).map((p) => [p.handle, p]))
    },
    collectionProducts: async (h: string) => {
      loads(`collection ${h}`)
      return list
    },
    collectionsProducts: async (hs: string[]) => {
      loads(`collections ${hs}`)
      return new Map(hs.map((h) => [h, list]))
    },
    relatedProducts: async () => {
      loads('related')
      return list
    },
    menu: async (h: string) => {
      loads(`menu ${h}`)
      return { handle: h, title: h, links: [] }
    },
  }) as unknown as LiquidDataSource

/** The page's own source: asking it for a product is the mistake these tests are for. */
const own = (more: Partial<LiquidDataSource> = {}) =>
  ({
    ...rupees(),
    product: () => Promise.reject(new Error('priced read')),
    collectionProducts: () => Promise.reject(new Error('priced read')),
    relatedProducts: () => Promise.reject(new Error('priced read')),
    ...more,
  }) as LiquidDataSource

const open = (pricing: MarketPricing | null, catalogId: string | null = null, list = [mouse]) =>
  cachedLiquidData('s1', own(), { rupees: rupees(list), pricing, catalogId })

const prices = (p: LiquidProductData | null | undefined) =>
  p?.variants.map((v) => [v.price, v.compareAtPrice])

const IN_RUPEES = [
  [100_000, 120_000],
  [0, null],
]
const IN_USD = [
  [1_000, 1_200],
  [0, null],
]
const IN_AED = [
  [4_000, 4_800],
  [0, null],
]

beforeEach(() => {
  kept.clear()
  loads.mockClear()
})

describe('theme data shared between a store’s markets', () => {
  it.each([
    ['a market abroad first', [usd, null, aed], [IN_USD, IN_RUPEES, IN_AED]],
    ['rupees first', [null, aed, usd], [IN_RUPEES, IN_AED, IN_USD]],
  ])('each market reads its own currency from one load: %s', async (_name, order, want) => {
    for (const [i, pricing] of order.entries()) {
      const data = open(pricing)
      expect(prices(await data.product('mouse'))).toEqual(want[i])
      expect(prices((await data.products?.(['mouse']))?.get('mouse'))).toEqual(want[i])
      expect(prices((await data.collectionProducts('mice', 4))[0])).toEqual(want[i])
      expect(prices((await data.collectionsProducts?.(['pads'], 4))?.get('pads')?.[0])).toEqual(
        want[i],
      )
      expect(prices((await data.relatedProducts('p1', 4))[0])).toEqual(want[i])
      await data.menu('main')
    }
    expect(loads.mock.calls.flat()).toEqual([
      'product mouse',
      'collection mice',
      'collections pads',
      'related',
      'menu main',
    ])
  })

  it('gives each catalog its own products and its own fixed prices', async () => {
    const fixed: MarketPricing = {
      ...usd,
      fixedMinor: { v1: 1_999 },
      compareAtFixedMinor: { v1: 2_499 },
    }
    expect(await open(usd, 'empty', []).collectionProducts('mice', 4)).toEqual([])
    expect(prices((await open(usd, 'all').collectionProducts('mice', 4))[0])).toEqual(IN_USD)
    // The same currency and rate, so only the fixed price tells the two markets apart.
    expect(prices((await open(fixed, 'all').collectionProducts('mice', 4))[0])).toEqual([
      [1_999, 2_499],
      [0, null],
    ])
    expect(prices((await open(usd, 'all').collectionProducts('mice', 4))[0])).toEqual(IN_USD)
    expect(await open(usd, 'empty').collectionProducts('mice', 4)).toEqual([])
  })

  it('keeps stock and the rupee copy as loaded, and says nothing about the market in a key', async () => {
    const before = structuredClone(mouse)
    const sold = await open(usd).product('mouse')
    expect(sold?.variants[0]).toMatchObject({ available: true, inventoryQuantity: 3 })
    expect(mouse).toEqual(before)
    expect([...kept.keys()]).toEqual(['s1|liquid-data|p|mouse'])
  })
})
