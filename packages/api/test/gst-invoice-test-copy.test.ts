import { createMerchantAuth } from '@commerce/auth'
import { gstinCheckChar } from '@commerce/core/gstin'
import {
  address,
  createDb,
  notification,
  order,
  orderLine,
  orderNote,
  product,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { invoice } from '@commerce/plugin-gst-invoices/schema'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

/**
 * "Send a test copy to me" on the invoice page (owner, 29 Nov 2026): the job always goes to the
 * signed-in member's own email, never the buyer's, and nothing buyer-facing is written.
 */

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
const BUYER = 'aarav@example.com'

async function merchant(email: string, slug: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  const headers = new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: 'Waimers',
      organizationId: org?.id as string,
      gstin: SELLER,
      address: { line1: '14 Sector 29', city: 'Gurugram', state: 'HR', pincode: '122001' },
      apps: { installed: ['gst-invoices'] },
    })
    .returning()
  const jobs: { name: string; data: Record<string, unknown> }[] = []
  return {
    ctx: {
      db: app,
      auth,
      headers,
      notifications: { add: async () => undefined },
      appJobs: {
        add: async (_name: string, data: { name: string; data: Record<string, unknown> }) => {
          jobs.push(data)
        },
      },
    } as unknown as ApiContext,
    storeId: s?.id as string,
    jobs,
  }
}

/** A paid order of two kurtas to Mumbai, with the buyer's email on it. */
async function seedOrder(storeId: string) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'kurta', title: 'Kurta' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p?.id as string,
      title: 'M',
      sku: 'KRT-1',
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
      number: 1,
      status: 'open',
      paymentStatus: 'paid',
      checkoutPaidAt: new Date(),
      paymentMethod: 'razorpay',
      shippingAddressId: a?.id,
      subtotalPaise: 200_000,
      shippingPaise: 0,
      totalPaise: 200_000,
      email: BUYER,
    })
    .returning()
  await owner.insert(orderLine).values({
    storeId,
    orderId: o?.id as string,
    variantId: v?.id as string,
    title: 'Kurta',
    variantTitle: 'M',
    quantity: 2,
    unitPricePaise: 100_000,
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

describe('gstInvoices.emailTestCopy', () => {
  it("queues the email job to the signed-in member's address only, never the buyer", async () => {
    const m = await merchant('staff@example.com', 'store-a')
    const orderId = await seedOrder(m.storeId)
    await call(appRouter.gstInvoices.generate, { orderId }, { context: m.ctx })
    const [row] = await owner.select().from(invoice).where(eq(invoice.orderId, orderId))
    const notesBefore = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    m.jobs.length = 0

    const out = await call(
      appRouter.gstInvoices.emailTestCopy,
      { id: row?.id as string },
      { context: m.ctx },
    )

    expect(out.to).toBe('staff@example.com')
    expect(m.jobs).toHaveLength(1)
    expect(m.jobs[0]).toMatchObject({
      name: 'email',
      data: { batchId: out.batchId, ids: [row?.id], testTo: 'staff@example.com' },
    })
    expect(JSON.stringify(m.jobs[0])).not.toContain(BUYER)
    // Nothing buyer-facing: no timeline note and no "sent" message on the order.
    const notesAfter = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    expect(notesAfter).toHaveLength(notesBefore.length)
    expect(
      await owner.select().from(notification).where(eq(notification.orderId, orderId)),
    ).toEqual([])
  })

  it("refuses another store's invoice", async () => {
    const a = await merchant('a@example.com', 'store-a')
    const b = await merchant('b@example.com', 'store-b')
    const orderId = await seedOrder(a.storeId)
    await call(appRouter.gstInvoices.generate, { orderId }, { context: a.ctx })
    const [row] = await owner.select().from(invoice).where(eq(invoice.orderId, orderId))
    await expect(
      call(appRouter.gstInvoices.emailTestCopy, { id: row?.id as string }, { context: b.ctx }),
    ).rejects.toThrow(/not found/i)
    expect(b.jobs).toEqual([])
  })
})
