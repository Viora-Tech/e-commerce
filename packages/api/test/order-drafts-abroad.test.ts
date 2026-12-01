/** International draft orders through the router: market, invoice and convert (owner, 1 Dec 2026). */
import { createMerchantAuth } from '@commerce/auth'
import { createMarket } from '@commerce/core'
import { createDb, inventoryLevel, product, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const sent: { otp: string }[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sent.push(m)
  },
})

async function signIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

const ctx = (headers: Headers) =>
  ({ db: app, auth, headers, notifications: { add: async () => undefined } }) as ApiContext

async function merchant(email: string, slug: string) {
  const headers = await signIn(email)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({ slug, name: slug, organizationId: org?.id as string })
    .returning()
  return { ctx: ctx(headers), storeId: s?.id as string }
}

async function seedVariant(storeId: string, onHand: number) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Black', pricePaise: 100000 })
    .returning()
  const variantId = v?.id as string
  await owner.insert(inventoryLevel).values({ storeId, variantId, onHand })
  return variantId
}

const usDraft = (variantId: string) => ({
  customerId: null,
  email: 'jordan@example.com',
  phone: '+14155550100',
  customerName: 'Jordan Lee',
  shipping: {
    name: 'Jordan Lee',
    line1: '500 Market St',
    city: 'San Francisco',
    stateCode: 'CA',
    pincode: '94105',
    phone: '+14155550100',
    countryCode: 'US',
  },
  billingSameAsShipping: true,
  lines: [{ variantId, quantity: 1, unitPricePaise: 100000 }],
  discountPaise: 0,
  discountLabel: null,
  shippingPaise: 0,
  paymentMethod: 'manual',
  note: null,
})

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('draft orders to another country', () => {
  it('blocks the invoice and the convert until a market sells there, then places an export', async () => {
    const m = await merchant('a@example.com', 'drafts-us')
    const variantId = await seedVariant(m.storeId, 5)
    const { id } = await call(
      appRouter.orders.saveDraft,
      { draft: usDraft(variantId) },
      { context: m.ctx },
    )
    const none = await call(
      appRouter.orders.draftMarket,
      { countryCode: 'US', variantIds: [variantId] },
      { context: m.ctx },
    )
    expect(none).toMatchObject({ country: 'US', blocked: true, market: null })
    await expect(
      call(appRouter.orders.sendInvoice, { id }, { context: m.ctx }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringContaining('No market sells to United States'),
    })
    await expect(
      call(appRouter.orders.convertDraft, { id }, { context: m.ctx }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })

    await withStore(app, m.storeId, (tx) =>
      createMarket({ storeId: m.storeId, tx }, { name: 'USA', countries: ['US'], currency: 'usd' }),
    )
    const found = await call(
      appRouter.orders.draftMarket,
      { countryCode: 'US', variantIds: [variantId] },
      { context: m.ctx },
    )
    expect(found).toMatchObject({ blocked: false, market: { name: 'USA', currency: 'USD' } })
    expect(found.countries).toEqual(expect.arrayContaining(['IN', 'US']))
    const sentTo = await call(appRouter.orders.sendInvoice, { id }, { context: m.ctx })
    expect(sentTo.sentTo).toBe('jordan@example.com')
    const row = await call(appRouter.orders.convertDraft, { id }, { context: m.ctx })
    expect(row).toMatchObject({ status: 'open', taxRegime: 'export_lut', taxPaise: 0 })
  })

  it('estimates no GST for an export', async () => {
    const m = await merchant('a@example.com', 'drafts-us-gst')
    const variantId = await seedVariant(m.storeId, 5)
    const r = await call(
      appRouter.orders.estimateDraftGst,
      { lines: [{ variantId, quantity: 1 }], totalPaise: 100000, countryCode: 'US' },
      { context: m.ctx },
    )
    expect(r).toMatchObject({ taxPaise: 0, regime: 'export_lut' })
  })
})
