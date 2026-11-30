/** SOURCE OF TRUTH: market shipping coverage against the database — WHAT: adding a market never writes zones; coverage reads zones and rates under RLS / WHY: zones are the merchant's, and an unpriced country can't check out */
import { createDb, shippingZone, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { createShippingZone } from '../shipping/rates-service'
import { createMarket } from './service'
import { type CoverageCourier, loadMarketShippingCoverage } from './shipping-coverage'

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
  return s?.id as string
}

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

const shipglobal: CoverageCourier = { id: 'shipglobal', label: 'ShipGlobal', international: true }
const usMarket = { name: 'United States', countries: ['US'], currency: 'usd' }
const flatRate = {
  name: 'Standard',
  condition: 'none' as const,
  minValue: null,
  maxValue: null,
  pricePaise: 150000,
  freeAbovePaise: null,
  codSurchargePaise: null,
  minTransitDays: null,
  maxTransitDays: null,
}

describe('market shipping coverage', () => {
  it.each([
    ['with ShipGlobal connected', [shipglobal]],
    ['without an international courier', []],
  ])(
    'adding a US market %s creates no zone and shows the US without shipping',
    async (_, couriers) => {
      const storeId = await newStore('waimers')
      const us = await inStore(storeId, (ctx) => createMarket(ctx, usMarket))
      expect(await owner.select().from(shippingZone)).toEqual([])
      const coverage = await inStore(storeId, (ctx) => loadMarketShippingCoverage(ctx.tx, couriers))
      expect(coverage.find((c) => c.marketId === us.id)).toEqual({
        marketId: us.id,
        covered: [],
        uncovered: ['US'],
        zoneNames: [],
        courier: couriers.length ? { id: 'shipglobal', label: 'ShipGlobal' } : null,
      })
    },
  )

  it('covers a country once a zone with a rate names it, and reads only this store', async () => {
    const storeId = await newStore('waimers')
    const other = await newStore('other')
    await inStore(other, (ctx) =>
      createShippingZone(ctx.tx, other, {
        name: 'World',
        countryCodes: ['*'],
        stateCodes: [],
        pincodeRules: [],
        rates: [flatRate],
      }),
    )
    const us = await inStore(storeId, (ctx) => createMarket(ctx, usMarket))
    await inStore(storeId, (ctx) =>
      createShippingZone(ctx.tx, storeId, {
        name: 'USA',
        countryCodes: ['US'],
        stateCodes: [],
        pincodeRules: [],
        rates: [],
      }),
    )
    const before = await inStore(storeId, (ctx) => loadMarketShippingCoverage(ctx.tx, []))
    expect(before.find((c) => c.marketId === us.id)?.uncovered).toEqual(['US'])

    await inStore(storeId, (ctx) =>
      createShippingZone(ctx.tx, storeId, {
        name: 'North America',
        countryCodes: ['US', 'CA'],
        stateCodes: [],
        pincodeRules: [],
        rates: [flatRate],
      }),
    )
    const after = await inStore(storeId, (ctx) => loadMarketShippingCoverage(ctx.tx, []))
    expect(after.find((c) => c.marketId === us.id)).toMatchObject({
      covered: ['US'],
      uncovered: [],
      zoneNames: ['North America'],
    })
  })
})
