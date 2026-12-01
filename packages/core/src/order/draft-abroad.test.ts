/** SOURCE OF TRUTH: tests for draft orders to another country — WHAT: address rules per country, the market from the shipping country, zero-rated export GST, ShipGlobal rates for a draft (faked courier), and the order a converted abroad draft becomes / WHY: owner, 1 Dec 2026: a customer in the USA ordered through staff, and drafts only took an Indian address */

import {
  address,
  createDb,
  inventoryLevel,
  order,
  payment,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { RateOption } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { createMarket } from '../markets/service'
import { type CourierQuoter, clearCourierQuoteCache } from '../shipping/courier-calculated'
import { createShippingZone } from '../shipping/rates-service'
import { DraftAddressSchema } from './draft-billing'
import { DraftCodAbroad, DraftNoMarket, draftMarket } from './draft-market'
import { quoteDraftShipping } from './draft-shipping'
import { previewDraftGst } from './draft-tax'
import { convertDraft, createDraft, type DraftInput, DraftInputSchema } from './drafts'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
  clearCourierQuoteCache()
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

const usAddress = {
  name: 'Jordan Lee',
  line1: '500 Market St',
  city: 'San Francisco',
  stateCode: 'California',
  pincode: '94105',
  phone: '+1 415 555 0100',
  countryCode: 'US',
}

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'waimers',
      name: 'Waimers',
      address: { line1: 'Plot 1', city: 'Gurugram', state: 'HR', pincode: '122001' },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({
      storeId: s.id,
      productId: p.id,
      title: 'Black',
      pricePaise: 300000,
      weightGrams: 400,
    })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 20 })
  return { storeId: s.id, variantId: v.id }
}

/** Parsed like the router parses it, so defaults and the address check apply. */
const draftInput = (variantId: string, extra: Partial<DraftInput> = {}): DraftInput =>
  DraftInputSchema.parse({
    email: 'jordan@example.com',
    shipping: usAddress,
    billingSameAsShipping: true,
    lines: [{ variantId, quantity: 1 }],
    paymentMethod: 'manual',
    ...extra,
  })

const shipGlobal: RateOption = {
  serviceId: 'SGD',
  serviceLabel: 'ShipGlobal Direct',
  carrier: 'UPS',
  pricePaise: 120000,
  minTransitDays: 6,
  maxTransitDays: 9,
  codAvailable: false,
  charges: [],
  chargeableWeightGrams: 500,
}

describe('draft address per country', () => {
  it('keeps India to a 6-digit PIN code and an Indian state', () => {
    const india = { ...usAddress, countryCode: undefined, stateCode: 'HR', pincode: '122001' }
    expect(DraftAddressSchema.safeParse(india).success).toBe(true)
    expect(DraftAddressSchema.safeParse({ ...india, pincode: '94105' }).success).toBe(false)
  })

  it('checks a US ZIP code and asks for its state; other countries are lenient', () => {
    expect(DraftAddressSchema.safeParse(usAddress).success).toBe(true)
    expect(DraftAddressSchema.safeParse({ ...usAddress, pincode: '9410' }).success).toBe(false)
    expect(DraftAddressSchema.safeParse({ ...usAddress, stateCode: '' }).success).toBe(false)
    expect(
      DraftAddressSchema.safeParse({
        ...usAddress,
        countryCode: 'GB',
        stateCode: '',
        pincode: 'SW1A 1AA',
      }).success,
    ).toBe(true)
    // Kenya has no postcode rule of its own: 2 to 10 letters or digits will do.
    expect(
      DraftAddressSchema.safeParse({
        ...usAddress,
        countryCode: 'KE',
        stateCode: '',
        pincode: '00100',
      }).success,
    ).toBe(true)
  })

  it('stores an address abroad as checkout does: country, region code and name, E.164 phone', async () => {
    const { storeId, variantId } = await seed()
    const draft = await inStore(storeId, (ctx) => createDraft(ctx, draftInput(variantId)))
    const [o] = await owner.select().from(order).where(eq(order.id, draft.id))
    const [a] = await owner
      .select()
      .from(address)
      .where(eq(address.id, o?.shippingAddressId ?? ''))
    expect(a).toMatchObject({
      country: 'US',
      stateCode: 'CA',
      province: 'California',
      pincode: '94105',
      phone: '+14155550100',
    })
  })
})

describe('draft market', () => {
  it('finds no market for the USA until one sells there; India is the home market', async () => {
    const { storeId, variantId } = await seed()
    const before = await inStore(storeId, (ctx) => draftMarket(ctx, 'US', [variantId]))
    expect(before).toMatchObject({ country: 'US', market: null, blocked: true })
    await inStore(storeId, (ctx) =>
      createMarket(ctx, { name: 'United States', countries: ['US'], currency: 'usd' }),
    )
    const after = await inStore(storeId, (ctx) => draftMarket(ctx, 'us', [variantId]))
    expect(after).toMatchObject({
      country: 'US',
      blocked: false,
      market: { name: 'United States', currency: 'USD', isPrimary: false },
      unsoldVariantIds: [],
    })
    const india = await inStore(storeId, (ctx) => draftMarket(ctx, 'IN'))
    expect(india.blocked).toBe(false)
  })
})

describe('converting a draft abroad', () => {
  it('refuses with no market selling there, and refuses cash on delivery abroad', async () => {
    const { storeId, variantId } = await seed()
    const draft = await inStore(storeId, (ctx) => createDraft(ctx, draftInput(variantId)))
    await expect(inStore(storeId, (ctx) => convertDraft(ctx, draft.id))).rejects.toBeInstanceOf(
      DraftNoMarket,
    )
    await inStore(storeId, (ctx) =>
      createMarket(ctx, { name: 'United States', countries: ['US'], currency: 'usd' }),
    )
    await expect(
      inStore(storeId, (ctx) => convertDraft(ctx, draft.id, { paymentMethod: 'cod' })),
    ).rejects.toBeInstanceOf(DraftCodAbroad)
  })

  it('zero-rates the export (no IGST under a LUT) in the estimate and the order', async () => {
    const { storeId, variantId } = await seed()
    await inStore(storeId, (ctx) =>
      createMarket(ctx, { name: 'United States', countries: ['US'], currency: 'usd' }),
    )
    const estimate = await inStore(storeId, (ctx) =>
      previewDraftGst(ctx, {
        lines: [{ variantId, quantity: 1 }],
        totalPaise: 300000,
        reductionPaise: 0,
        stateCode: null,
        countryCode: 'US',
      }),
    )
    expect(estimate).toMatchObject({ taxPaise: 0, regime: 'export_lut' })
    const domestic = await inStore(storeId, (ctx) =>
      previewDraftGst(ctx, {
        lines: [{ variantId, quantity: 1 }],
        totalPaise: 300000,
        reductionPaise: 0,
        stateCode: 'HR',
      }),
    )
    expect(domestic.regime).toBe('domestic_gst')
    expect(domestic.taxPaise).toBeGreaterThan(0)

    const draft = await inStore(storeId, (ctx) => createDraft(ctx, draftInput(variantId)))
    const placed = await inStore(storeId, (ctx) => convertDraft(ctx, draft.id))
    expect(placed).toMatchObject({ status: 'open', taxRegime: 'export_lut', taxPaise: 0 })
    const pays = await owner.select().from(payment).where(eq(payment.orderId, draft.id))
    expect(pays).toHaveLength(1)
  })
})

describe('shipping a draft abroad', () => {
  it("offers ShipGlobal's live services and books the one picked", async () => {
    const { storeId, variantId } = await seed()
    await inStore(storeId, (ctx) =>
      createMarket(ctx, { name: 'United States', countries: ['US'], currency: 'usd' }),
    )
    await inStore(storeId, (ctx) =>
      createShippingZone(ctx.tx, storeId, {
        name: 'United States',
        countryCodes: ['US'],
        stateCodes: [],
        pincodeRules: [],
        rates: [
          {
            name: 'ShipGlobal',
            condition: 'none',
            minValue: null,
            maxValue: null,
            pricePaise: 0,
            freeAbovePaise: null,
            codSurchargePaise: null,
            minTransitDays: null,
            maxTransitDays: null,
            courierAppId: 'shipglobal',
            handlingFeePaise: 5000,
          },
        ],
      }),
    )
    const asked: unknown[] = []
    const quoter: CourierQuoter = async (_tx, q) => {
      asked.push(q)
      return [shipGlobal]
    }
    const quote = await inStore(storeId, (ctx) =>
      quoteDraftShipping(
        ctx,
        {
          lines: [{ variantId, quantity: 2 }],
          valuePaise: 600000,
          to: { countryCode: 'US', pincode: '94105', stateCode: 'CA' },
        },
        { storeId, quoter },
      ),
    )
    expect(asked).toEqual([
      expect.objectContaining({
        appId: 'shipglobal',
        countryCode: 'US',
        postcode: '94105',
        weightGrams: 800,
      }),
    ])
    if (quote.kind !== 'rates') throw new Error(`expected rates, got ${quote.kind}`)
    const [option] = quote.options
    expect(option).toMatchObject({
      name: 'ShipGlobal Direct',
      pricePaise: 125000,
      courier: { appId: 'shipglobal', serviceId: 'SGD', handlingFeePaise: 5000 },
    })
    if (!option) throw new Error('no option')
    const { pricePaise, ...rate } = option
    const draft = await inStore(storeId, (ctx) =>
      createDraft(ctx, draftInput(variantId, { shippingPaise: pricePaise, shippingRate: rate })),
    )
    const placed = await inStore(storeId, (ctx) => convertDraft(ctx, draft.id))
    expect(placed).toMatchObject({
      shippingPaise: 125000,
      totalPaise: 425000,
      shippingRateName: 'ShipGlobal Direct',
      shipping: { courier: { appId: 'shipglobal', serviceId: 'SGD' }, pricePaise: 125000 },
    })
  })

  it('says the courier gave no price rather than offering ₹0', async () => {
    const { storeId, variantId } = await seed()
    await inStore(storeId, (ctx) =>
      createShippingZone(ctx.tx, storeId, {
        name: 'World',
        countryCodes: ['*'],
        stateCodes: [],
        pincodeRules: [],
        rates: [
          {
            name: 'ShipGlobal',
            condition: 'none',
            minValue: null,
            maxValue: null,
            pricePaise: 0,
            freeAbovePaise: null,
            codSurchargePaise: null,
            minTransitDays: null,
            maxTransitDays: null,
            courierAppId: 'shipglobal',
            handlingFeePaise: 0,
          },
        ],
      }),
    )
    const quote = await inStore(storeId, (ctx) =>
      quoteDraftShipping(
        ctx,
        {
          lines: [{ variantId, quantity: 1 }],
          valuePaise: 300000,
          to: { countryCode: 'AU', pincode: '2000', stateCode: 'NSW' },
        },
        { storeId, quoter: async () => [] },
      ),
    )
    expect(quote).toEqual({ kind: 'none', courierUnavailable: true })
  })
})
