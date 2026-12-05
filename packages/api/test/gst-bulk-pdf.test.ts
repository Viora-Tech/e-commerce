import { createMerchantAuth } from '@commerce/auth'
import { gstinCheckChar } from '@commerce/core/gstin'
import { address, createDb, order, orderLine, product, store, variant } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { invoice } from '@commerce/plugin-gst-invoices/schema'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

/**
 * Bulk Print and Download zip on the Invoices list (#1842): a selection of only recorded
 * invoices (no PDF) used to print a blank page and zip nothing; now it is refused, and a mixed
 * one goes ahead with the left-out count from `checkBulkPdfs`.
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
const NO_PDF = 'None of the selected invoices has a PDF. Recorded invoices need Make PDF first.'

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

/** A paid order of one kurta (12%, HSN 620520) to Mumbai. */
async function seedOrder(storeId: string, n: number) {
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
      subtotalPaise: 100_000,
      shippingPaise: 0,
      totalPaise: 100_000,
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
    unitPricePaise: 100_000,
    gstRatePercent: 12,
    hsCode: '620520',
  })
  return o?.id as string
}

type Merchant = Awaited<ReturnType<typeof merchant>>

const rowOf = async (orderId: string) => {
  const [row] = await owner.select().from(invoice).where(eq(invoice.orderId, orderId))
  return row as typeof invoice.$inferSelect
}

/** An invoice issued in Koomerce: it has a PDF. */
async function issued(m: Merchant, n: number) {
  const orderId = await seedOrder(m.storeId, n)
  await call(appRouter.gstInvoices.generate, { orderId }, { context: m.ctx })
  return (await rowOf(orderId)).id
}

/** "Already invoiced" from the Queue: recorded, no PDF until Make PDF. */
async function recorded(m: Merchant, n: number) {
  const orderId = await seedOrder(m.storeId, n)
  await call(appRouter.gstInvoices.queue.add, { orderIds: [orderId] }, { context: m.ctx })
  const draft = await rowOf(orderId)
  await call(
    appRouter.gstInvoices.queue.recordExternal,
    { id: draft.id, number: `OLD/${n}`, invoiceDate: new Date(Date.now() - 86_400_000) },
    { context: m.ctx },
  )
  return draft.id
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('Bulk print and download with recorded invoices (#1842)', () => {
  it('refuses a selection where no invoice has a PDF', async () => {
    const m = await merchant()
    const ids = [await recorded(m, 1), await recorded(m, 2)]

    const check = await call(appRouter.gstInvoices.checkBulkPdfs, { ids }, { context: m.ctx })
    expect(check).toEqual({ withPdf: 0, skipped: 2 })
    await expect(
      call(appRouter.gstInvoices.bulkPrint, { ids }, { context: m.ctx }),
    ).rejects.toThrow(NO_PDF)
    await expect(
      call(appRouter.gstInvoices.bulkDownload, { ids }, { context: m.ctx }),
    ).rejects.toThrow(NO_PDF)
  })

  it('prints and zips a mixed selection without the recorded one, which the check counts', async () => {
    const m = await merchant()
    const ids = [await issued(m, 1), await recorded(m, 2)]

    const check = await call(appRouter.gstInvoices.checkBulkPdfs, { ids }, { context: m.ctx })
    expect(check).toEqual({ withPdf: 1, skipped: 1 })

    const pdf = await call(appRouter.gstInvoices.bulkPrint, { ids }, { context: m.ctx })
    expect(pdf.type).toBe('application/pdf')
    expect(pdf.size).toBeGreaterThan(0)
    const zip = await call(appRouter.gstInvoices.bulkDownload, { ids }, { context: m.ctx })
    expect(zip.type).toBe('application/zip')
    expect(zip.size).toBeGreaterThan(0)
  })
})
