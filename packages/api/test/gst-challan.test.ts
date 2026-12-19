/** SOURCE OF TRUTH: `gstInvoices.challans.*` — WHAT: the dialog's starting values for a warranty replacement, one number however often it is asked, the same PDF again, the order card's list, a cancel / WHY: the rules live in plugin-gst-invoices; this is what the admin gets */
import { createMerchantAuth } from '@commerce/auth'
import { gstinCheckChar } from '@commerce/core/gstin'
import {
  address,
  createDb,
  order,
  orderLine,
  orderReplacement,
  product,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { deliveryChallan, invoice } from '@commerce/plugin-gst-invoices/schema'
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
const SELLER = `06AAPFU0939F1Z${gstinCheckChar('06AAPFU0939F1Z')}`

async function merchant() {
  await auth.api.sendVerificationOTP({ body: { email: 'a@example.com', type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email: 'a@example.com', otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  const headers = new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
  const org = await auth.api.createOrganization({ headers, body: { name: 'w', slug: 'w' } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'w',
      name: 'Waimers',
      organizationId: org?.id as string,
      gstin: SELLER,
      address: { line1: '14 Sector 29', city: 'Gurugram', state: 'HR', pincode: '122001' },
      apps: { installed: ['gst-invoices'] },
    })
    .returning()
  return {
    ctx: { db: app, auth, headers, notifications: { add: async () => undefined } } as ApiContext,
    storeId: s?.id as string,
  }
}

/** An order of one kurta (₹1,000 with 12% GST, HSN 620520) to Mumbai. */
async function seedOrder(storeId: string, n: number, totalPaise = 100_000) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: `kurta-${n}`, title: 'Kurta' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p?.id as string,
      title: 'M',
      sku: `KRT-${n}`,
      hsCode: '620520',
      pricePaise: 100_000,
    })
    .returning()
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Aarav Mehta',
      line1: 'Carter Road',
      city: 'Mumbai',
      stateCode: 'MH',
      pincode: '400050',
      country: 'IN',
      phone: '9820012345',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: n,
      status: 'open',
      paymentStatus: 'paid',
      checkoutPaidAt: new Date(),
      paymentMethod: 'razorpay',
      shippingAddressId: a?.id,
      subtotalPaise: totalPaise,
      shippingPaise: 0,
      totalPaise,
      email: 'aarav@example.com',
    })
    .returning()
  await owner.insert(orderLine).values({
    storeId,
    orderId: o?.id as string,
    variantId: v?.id as string,
    title: 'Kurta',
    variantTitle: 'M',
    quantity: 1,
    unitPricePaise: totalPaise,
    gstRatePercent: 12,
    hsCode: '620520',
  })
  return o?.id as string
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const REASON = 'Free replacement under warranty for order #1, not a sale'
const challans = appRouter.gstInvoices.challans

/** Order #2 sent free for order #1. */
async function replacement() {
  const m = await merchant()
  const old = await seedOrder(m.storeId, 1)
  const orderId = await seedOrder(m.storeId, 2, 0)
  await owner.insert(orderReplacement).values({
    storeId: m.storeId,
    orderId,
    replacesOrderId: old,
    itemState: 'waiting',
    createdBy: 'a@example.com',
  })
  return { ...m, orderId, old }
}

describe('delivery challan of a warranty replacement', () => {
  it('names the old order, uses one number for every retry and prints it again', async () => {
    const m = await replacement()
    const context = { context: m.ctx }
    const plan = await call(challans.plan, { orderId: m.orderId }, context)
    expect(plan).toEqual({
      reason: REASON,
      suggestedValuePaise: 89_286,
      missingHsn: [],
      inInvoiceQueue: false,
    })
    const input = { orderId: m.orderId, reason: REASON, valuePaise: 89_286 }
    const first = await call(challans.make, input, context)
    const again = await call(challans.make, { ...input, valuePaise: 5 }, context)
    expect(first).toMatchObject({
      created: true,
      number: expect.stringMatching(/^DC\/\d\d-\d\d\/0001$/),
    })
    expect(again).toEqual({ ...first, created: false })

    const pdf = await call(challans.download, { id: first.id }, context)
    expect(pdf.type).toBe('application/pdf')
    expect(pdf.name).toBe(`${first.number.replace(/\//g, '-')}.pdf`)
    expect(pdf.size).toBeGreaterThan(1000)

    const card = await call(appRouter.gstInvoices.forOrder, { orderId: m.orderId }, context)
    expect(card.challans).toMatchObject([
      { number: first.number, status: 'issued', valuePaise: 89_286 },
    ])
    expect(card.documents).toEqual([])
    expect(await owner.select().from(invoice)).toEqual([])
  })

  it('a cancel keeps the row and its number', async () => {
    const m = await replacement()
    const context = { context: m.ctx }
    const input = { orderId: m.orderId, reason: REASON, valuePaise: 100 }
    const made = await call(challans.make, input, context)
    await call(challans.cancel, { id: made.id }, context)
    await call(challans.cancel, { id: made.id }, context)
    const next = await call(challans.make, input, context)
    expect(next.number).toMatch(/0002$/)
    const rows = await owner.select().from(deliveryChallan)
    expect(rows.map((r) => r.status).sort()).toEqual(['cancelled', 'issued'])
    expect(rows.every((r) => r.createdBy === 'a@example.com')).toBe(true)
  })

  it('refuses a paid order in plain words, and a value of 0', async () => {
    const m = await replacement()
    const context = { context: m.ctx }
    const paid = { orderId: m.old, reason: REASON, valuePaise: 100 }
    await expect(call(challans.plan, { orderId: m.old }, context)).rejects.toThrow('paid for this')
    await expect(call(challans.make, paid, context)).rejects.toThrow('paid for this')
    await expect(
      call(challans.make, { ...paid, orderId: m.orderId, valuePaise: 0 }, context),
    ).rejects.toThrow()
    expect(await owner.select().from(deliveryChallan)).toEqual([])
  })
})
