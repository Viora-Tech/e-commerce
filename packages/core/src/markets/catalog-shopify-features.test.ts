/** SOURCE OF TRUTH: catalog Shopify features tests — WHAT: include / exclude from the product table, the All tab, compare-at prices (fixed and "Include compare-at price"), CSV export and import matching / WHY: these change what a market sells and the prices shoppers abroad see */

import { createDb, product, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { presentmentCompareAtMinor, presentmentMinor } from '@commerce/money'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { setCatalogProducts } from './catalog-membership'
import { catalogPriceExport, matchCatalogPriceCsv } from './catalog-price-csv'
import { catalogProductPrices } from './catalog-product-prices'
import { withCatalogPricing } from './catalog-rules'
import { storeMarketCatalogs, unsoldInMarket } from './catalog-storefront'
import { createCatalog, getCatalog, updateCatalog } from './catalogs'
import { storeMarketPricing } from './rates'
import { createMarket, ensurePrimaryMarket } from './service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function newStore(slug: string) {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  const storeId = s?.id as string
  await withStore(app, storeId, (tx) => ensurePrimaryMarket(tx, storeId))
  return storeId
}

async function newProduct(storeId: string, handle: string, sku: string | null = null) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle, title: handle, status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p?.id as string,
      title: 'Default',
      sku,
      pricePaise: 100_000,
      mrpPaise: 150_000,
      trackInventory: false,
    })
    .returning()
  return { productId: p?.id as string, variantId: v?.id as string }
}

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

const gulfMarket = (storeId: string) =>
  inStore(storeId, (ctx) =>
    createMarket(ctx, {
      name: 'Gulf',
      countries: ['AE'],
      currency: 'AED',
      subfolder: 'ae',
      manualRate: '0.05',
    }),
  )

describe('catalog product table', () => {
  it('excluding from an all-products catalog names every other product', async () => {
    const storeId = await newStore('waimers')
    const shirt = await newProduct(storeId, 'shirt')
    const cap = await newProduct(storeId, 'cap')
    const gulf = await gulfMarket(storeId)
    const c = await inStore(storeId, (ctx) =>
      createCatalog(ctx, { name: 'Gulf', marketIds: [gulf.id] }),
    )
    const after = await inStore(storeId, (ctx) =>
      setCatalogProducts(ctx, { id: c.id, productIds: [cap.productId], included: false }),
    )
    expect(after.scope).toBe('chosen')
    expect(after.productIds).toEqual([shirt.productId])
    expect(
      await inStore(storeId, (ctx) =>
        unsoldInMarket(ctx.tx, gulf.id, [shirt.productId, cap.productId]),
      ),
    ).toEqual([cap.productId])

    const all = await inStore(storeId, (ctx) => catalogProductPrices(ctx, { id: c.id, tab: 'all' }))
    expect(all.rows.map((r) => [r.title, r.included])).toEqual([
      ['cap', false],
      ['shirt', true],
    ])

    const back = await inStore(storeId, (ctx) =>
      setCatalogProducts(ctx, { id: c.id, productIds: [cap.productId], included: true }),
    )
    expect([...back.productIds].sort()).toEqual([shirt.productId, cap.productId].sort())
  })
})

describe('catalog compare-at prices', () => {
  it('fixed compare-at prices and "Include compare-at price" reach the storefront pricing', async () => {
    const storeId = await newStore('waimers')
    const shirt = await newProduct(storeId, 'shirt')
    const cap = await newProduct(storeId, 'cap')
    const gulf = await gulfMarket(storeId)
    const c = await inStore(storeId, (ctx) =>
      createCatalog(ctx, {
        name: 'Gulf',
        marketIds: [gulf.id],
        prices: [
          { variantId: shirt.variantId, currency: 'AED', amountMinor: 4900, compareAtMinor: 6900 },
        ],
      }),
    )
    expect(c.prices[0]?.compareAtMinor).toBe(6900)
    const pricingOf = async () => {
      const found = (await inStore(storeId, (ctx) => storeMarketCatalogs(ctx.tx))).get(gulf.id)
      const base = (await inStore(storeId, (ctx) => storeMarketPricing(ctx.tx))).get(gulf.id)
      const p = withCatalogPricing(base ?? null, found?.pricing ?? null)
      if (!p) throw new Error('no pricing')
      return p
    }
    const p = await pricingOf()
    expect(presentmentMinor(100_000, p, shirt.variantId)).toBe(4900)
    expect(presentmentCompareAtMinor(150_000, 100_000, p, shirt.variantId)).toBe(6900)
    // ₹1,500 at 0.05 is AED 75.00 beside AED 50.00.
    expect(presentmentCompareAtMinor(150_000, 100_000, p, cap.variantId)).toBe(7500)

    await inStore(storeId, (ctx) => updateCatalog(ctx, { id: c.id, includeCompareAt: false }))
    const off = await pricingOf()
    expect(presentmentCompareAtMinor(150_000, 100_000, off, cap.variantId)).toBeNull()
    expect(presentmentCompareAtMinor(150_000, 100_000, off, shirt.variantId)).toBe(6900)
  })

  it('refuses a compare-at price at or below its price', async () => {
    const storeId = await newStore('waimers')
    const shirt = await newProduct(storeId, 'shirt')
    await expect(
      inStore(storeId, (ctx) =>
        createCatalog(ctx, {
          name: 'Gulf',
          prices: [
            {
              variantId: shirt.variantId,
              currency: 'AED',
              amountMinor: 4900,
              compareAtMinor: 4900,
            },
          ],
        }),
      ),
    ).rejects.toThrow('compare-at')
  })
})

describe('catalog CSV', () => {
  it('exports every variant and matches a file back by SKU or handle', async () => {
    const storeId = await newStore('waimers')
    const shirt = await newProduct(storeId, 'shirt', 'SH-1')
    const cap = await newProduct(storeId, 'cap')
    const c = await inStore(storeId, (ctx) =>
      createCatalog(ctx, {
        name: 'Gulf',
        prices: [{ variantId: shirt.variantId, currency: 'AED', amountMinor: 4900 }],
      }),
    )
    const rows = await inStore(storeId, (ctx) => catalogPriceExport(ctx, c.id))
    expect(rows.map((r) => [r.handle, r.sku, r.amountMinor])).toEqual([
      ['cap', null, null],
      ['shirt', 'SH-1', 4900],
    ])
    const csv = [
      'Handle,Title,Variant title,Variant SKU,Included,Price,Compare-at price,Currency',
      'x,,,SH-1,Yes,52.50,70,AED',
      'cap,,,,Yes,,,AED',
      'nope,,,,Yes,10,,AED',
      'shirt,,,,Yes,10,5,AED',
    ].join('\n')
    const got = await inStore(storeId, (ctx) =>
      matchCatalogPriceCsv(ctx, { id: c.id, csv, currencies: ['AED'] }),
    )
    expect(got.prices).toEqual([
      {
        variantId: shirt.variantId,
        currency: 'AED',
        label: 'shirt',
        amountMinor: 5250,
        compareAtMinor: 7000,
      },
    ])
    expect(got.cleared).toEqual([{ variantId: cap.variantId, currency: 'AED' }])
    expect(got.problems.map((p) => p.line)).toEqual([4, 5])
    // Import only reads: the saved price is unchanged.
    const saved = await inStore(storeId, (ctx) => getCatalog(ctx, c.id))
    expect(saved.prices[0]?.amountMinor).toBe(4900)
  })
})

describe('a fixed price in each market currency', () => {
  /** Gulf in AED and Australia in AUD on one catalog, with a shirt priced in both and in EUR. */
  async function twoCurrencies() {
    const storeId = await newStore('waimers')
    const shirt = await newProduct(storeId, 'shirt', 'SH-1')
    const cap = await newProduct(storeId, 'cap')
    const gulf = await gulfMarket(storeId)
    const australia = await inStore(storeId, (ctx) =>
      createMarket(ctx, {
        name: 'Australia',
        countries: ['AU'],
        currency: 'AUD',
        subfolder: 'au',
        manualRate: '0.02',
      }),
    )
    const c = await inStore(storeId, (ctx) =>
      createCatalog(ctx, {
        name: 'Abroad',
        marketIds: [gulf.id, australia.id],
        priceAdjustmentBp: 1000,
        prices: [
          { variantId: shirt.variantId, currency: 'AED', amountMinor: 4900, compareAtMinor: 6900 },
          { variantId: shirt.variantId, currency: 'AUD', amountMinor: 1900 },
          // No market here uses the euro.
          { variantId: shirt.variantId, currency: 'EUR', amountMinor: 1500, compareAtMinor: 1800 },
        ],
      }),
    )
    return { storeId, shirt, cap, gulf, australia, c }
  }

  it('each market uses the price in its own currency, and converts where there is none', async () => {
    const { storeId, shirt, cap, gulf, australia, c } = await twoCurrencies()
    const priceIn = async (marketId: string, variantId: string) => {
      const pricing = await inStore(storeId, (ctx) => storeMarketPricing(ctx.tx))
      const p = pricing.get(marketId)
      if (!p) throw new Error('no pricing')
      return presentmentMinor(100_000, p, variantId)
    }
    expect(await priceIn(gulf.id, shirt.variantId)).toBe(4900)
    expect(await priceIn(australia.id, shirt.variantId)).toBe(1900)
    // ₹1,000 at 0.05 is AED 50 and at 0.02 is AUD 20, plus the catalog's 10%.
    expect(await priceIn(gulf.id, cap.variantId)).toBe(5500)
    expect(await priceIn(australia.id, cap.variantId)).toBe(2200)

    await inStore(storeId, (ctx) =>
      updateCatalog(ctx, {
        id: c.id,
        prices: c.prices.filter((p) => p.currency !== 'AUD'),
      }),
    )
    expect(await priceIn(gulf.id, shirt.variantId)).toBe(4900)
    expect(await priceIn(australia.id, shirt.variantId)).toBe(2200)
  })

  it('keeps every price, also in a currency no market uses, when other parts are saved', async () => {
    const { storeId, shirt, australia, c } = await twoCurrencies()
    const amounts = (v: Awaited<ReturnType<typeof getCatalog>>) =>
      v.prices.map((p) => [p.currency, p.amountMinor, p.compareAtMinor])
    const all = [
      ['AED', 4900, 6900],
      ['AUD', 1900, null],
      ['EUR', 1500, 1800],
    ]
    expect(amounts(c)).toEqual(all)
    // The Gulf leaves; then the form's whole save, the shirt's variant archived meanwhile.
    const without = await inStore(storeId, (ctx) =>
      updateCatalog(ctx, { id: c.id, marketIds: [australia.id] }),
    )
    expect(amounts(without)).toEqual(all)
    await owner
      .update(variant)
      .set({ archivedAt: new Date() })
      .where(eq(variant.id, shirt.variantId))
    const saved = await inStore(storeId, (ctx) =>
      updateCatalog(ctx, { id: c.id, name: 'Abroad 2', prices: without.prices }),
    )
    expect(amounts(saved)).toEqual(all)
  })

  it('a rupee market on the same catalog leaves the prices abroad alone', async () => {
    const { storeId, gulf, australia, shirt, c } = await twoCurrencies()
    const india = await inStore(storeId, (ctx) =>
      createMarket(ctx, { name: 'Wholesale', countries: ['NP'], currency: 'INR' }),
    )
    const saved = await inStore(storeId, (ctx) =>
      updateCatalog(ctx, {
        id: c.id,
        marketIds: [india.id, gulf.id, australia.id],
        priceAdjustmentBp: 0,
        prices: c.prices,
      }),
    )
    expect(saved.prices.map((p) => p.currency)).toEqual(['AED', 'AUD', 'EUR'])
    const pricing = await inStore(storeId, (ctx) => storeMarketPricing(ctx.tx))
    const au = pricing.get(australia.id)
    expect(au && presentmentMinor(100_000, au, shirt.variantId)).toBe(1900)
  })

  it('exports a row per currency and reads each row into its own', async () => {
    const { storeId, shirt, cap, c } = await twoCurrencies()
    const rows = await inStore(storeId, (ctx) => catalogPriceExport(ctx, c.id))
    expect(rows.map((r) => [r.handle, r.currency, r.amountMinor])).toEqual([
      ['cap', 'AED', null],
      ['cap', 'AUD', null],
      ['shirt', 'AED', 4900],
      ['shirt', 'AUD', 1900],
      ['shirt', 'EUR', 1500],
    ])
    const csv = [
      'Handle,Variant SKU,Price,Currency',
      'shirt,SH-1,50,AED',
      'shirt,SH-1,21.50,aud',
      'cap,,,AUD',
      'cap,,9,',
      'shirt,SH-1,16,EUR',
    ].join('\n')
    const got = await inStore(storeId, (ctx) =>
      matchCatalogPriceCsv(ctx, { id: c.id, csv, currencies: ['AED', 'AUD'] }),
    )
    expect(got.prices.map((p) => [p.variantId, p.currency, p.amountMinor])).toEqual([
      [shirt.variantId, 'AED', 5000],
      [shirt.variantId, 'AUD', 2150],
    ])
    expect(got.cleared).toEqual([{ variantId: cap.variantId, currency: 'AUD' }])
    expect(got.problems.map((p) => p.line)).toEqual([5, 6])
  })
})
