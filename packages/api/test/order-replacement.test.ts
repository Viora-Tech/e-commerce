/** SOURCE OF TRUTH: "Mark as replacement" in the figures — WHAT: the link routes, every report that stops counting the replacement as a new sale, and GST that stays as it was / WHY: a replacement paid with the old order's money is not new money, but its GST is still the accountant's decision */
import { createMerchantAuth } from '@commerce/auth'
import {
  createDb,
  customer,
  order,
  orderLine,
  payment,
  product,
  role,
  rolePermission,
  store,
  storeMember,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { invoice } from '@commerce/plugin-gst-invoices/server'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

const sent: { email: string; otp: string }[] = []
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

function ctx(headers: Headers): ApiContext {
  return { db: app, auth, headers, notifications: { add: async () => undefined } }
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
const RANGE = { range: { key: '30d' as const } }

/** One store with an old paid order (₹1,000, cost ₹600) and its replacement (₹1,000, cost ₹700). */
async function seed() {
  const headers = await signIn('owner@example.com')
  const org = await auth.api.createOrganization({
    headers,
    body: { name: 'replacement', slug: 'replacement' },
  })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'replacement',
      name: 'Test store',
      organizationId,
      apps: { installed: ['gst-invoices'] },
    })
    .returning()
  const storeId = s?.id as string
  const context = ctx(headers)
  await call(appRouter.staff.me, {}, { context })
  const [cu] = await owner
    .insert(customer)
    .values({ storeId, email: 'shopper@example.com', name: 'Saket' })
    .returning()
  const customerId = cu?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Black', pricePaise: 100_000 })
    .returning()
  const place = async (number: number, placedAt: Date, costAtSalePaise: number, paid: string) => {
    const [o] = await owner
      .insert(order)
      .values({
        storeId,
        number,
        customerId,
        email: 'shopper@example.com',
        subtotalPaise: 100_000,
        taxPaise: 15_254,
        totalPaise: 100_000,
        status: 'open',
        paymentStatus: 'paid',
        placedAt,
      })
      .returning()
    const orderId = o?.id as string
    await owner.insert(orderLine).values({
      storeId,
      orderId,
      variantId: v?.id as string,
      title: 'Mouse',
      quantity: 1,
      unitPricePaise: 100_000,
      gstRatePercent: 18,
      costAtSalePaise,
    })
    await owner.insert(payment).values({
      storeId,
      orderId,
      provider: paid,
      providerRef: `${paid}-${number}`,
      amountPaise: 100_000,
      status: 'captured',
    })
    return orderId
  }
  const old = await place(1, daysAgo(5), 60_000, 'razorpay')
  const made = await place(2, daysAgo(2), 70_000, 'store_credit')
  await owner.insert(invoice).values({
    storeId,
    orderId: made,
    kind: 'tax_invoice',
    status: 'draft',
    snapshot: {},
    buyerName: 'Saket',
    taxablePaise: 84_746,
    cgstPaise: 7_627,
    sgstPaise: 7_627,
    igstPaise: 0,
    totalPaise: 100_000,
  })
  return { context, storeId, old, made, organizationId }
}

const report = async (context: ApiContext, slug: string) =>
  (await call(appRouter.analytics.report, { slug, ...RANGE }, { context })).totals as Record<
    string,
    number
  >

/** Every figure the link may move, and the GST ones it may not. */
async function figures(context: ApiContext) {
  const [sales, orders, aov, states, products, net, profit, overview, tiles] = await Promise.all([
    report(context, 'sales-over-time'),
    report(context, 'orders-over-time'),
    report(context, 'aov-over-time'),
    report(context, 'sales-by-state'),
    report(context, 'sales-by-product'),
    report(context, 'gross-to-net'),
    report(context, 'profit-by-month'),
    call(appRouter.analytics.overview, { range: { key: '30d' } }, { context }),
    call(appRouter.orders.tiles, undefined, { context }),
  ])
  return { sales, orders, aov, states, products, net, profit, overview, tiles }
}

describe('a replacement order in the figures', () => {
  it('is one sale with the old order in every report, and its GST stays', async () => {
    const t = await seed()
    const before = await figures(t.context)
    expect(before.sales).toMatchObject({ orders: 2, totalSales: 200_000, taxes: 30_508 })
    expect(before.orders.orders).toBe(2)

    await call(
      appRouter.orders.markReplacement,
      {
        orderId: t.made,
        replacesOrderId: t.old,
        itemState: 'waiting',
        supplierCreditPaise: 60_000,
      },
      { context: t.context },
    )
    const after = await figures(t.context)
    // Same GST, one order, one sale.
    expect(after.sales).toMatchObject({ orders: 1, totalSales: 100_000, taxes: 30_508 })
    expect(after.orders.orders).toBe(1)
    expect(after.states.orders).toBe(1)
    expect(before.products.grossSales).toBe(200_000)
    expect(after.products.grossSales).toBe(100_000)
    // Old sale without GST, less both items, plus the company's credit: one order's profit.
    expect(after.profit.orders).toBe(1)
    expect(after.profit.netSales).toBe(84_746)
    expect(after.profit.costOfGoods).toBe(60_000 + 70_000 - 60_000)
    const kpi = (f: typeof after, id: string) => f.overview.kpis.find((k) => k.id === id)?.value
    expect(kpi(before, 'orders')).toBe(2)
    expect(kpi(after, 'orders')).toBe(1)

    await call(appRouter.orders.removeReplacement, { orderId: t.made }, { context: t.context })
    expect(await figures(t.context)).toEqual(before)
  })

  it('gives the card the GST facts and changes no GST document', async () => {
    const t = await seed()
    const documents = () =>
      owner.select().from(invoice).where(eq(invoice.storeId, t.storeId)).orderBy(invoice.id)
    const before = await documents()
    const link = { orderId: t.made, replacesOrderId: t.old, itemState: 'not_returning' as const }
    await call(appRouter.orders.markReplacement, link, { context: t.context })
    const view = await call(
      appRouter.orders.replacement,
      { orderId: t.old },
      { context: t.context },
    )
    expect(view?.link).toMatchObject({ orderId: t.made, replacesOrderId: t.old })
    expect(view?.profit).not.toBeNull()
    expect(view?.gst).toMatchObject({
      old: { invoice: null, creditNote: null, creditNotePassed: false },
      made: { state: 'queued' },
    })
    expect(await documents()).toEqual(before)
    // Linked already: refused in words.
    await expect(
      call(appRouter.orders.markReplacement, link, { context: t.context }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('hides the profit from staff without Analytics', async () => {
    const t = await seed()
    const link = { orderId: t.made, replacesOrderId: t.old, itemState: 'waiting' as const }
    await call(appRouter.orders.markReplacement, link, { context: t.context })
    const headers = await signIn('staff@example.com')
    const userId = (await auth.api.getSession({ headers }))?.user.id as string
    const { organizationId, storeId } = t
    await auth.api.addMember({ body: { userId, role: 'member', organizationId } })
    await auth.api.setActiveOrganization({ headers, body: { organizationId } })
    const [r] = await owner
      .insert(role)
      .values({ storeId, slug: 'packer', name: 'Packer' })
      .returning()
    const roleId = r?.id as string
    await owner.insert(rolePermission).values({ storeId, roleId, permission: 'orders.read' })
    await owner.insert(storeMember).values({ storeId, userId, roleId })
    const staff = ctx(headers)
    await expect(
      call(appRouter.orders.profit, { orderId: t.made }, { context: staff }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const view = await call(appRouter.orders.replacement, { orderId: t.made }, { context: staff })
    expect(view?.link.replacesOrderId).toBe(t.old)
    expect(view?.profit).toBeNull()
  })
})

describe('which order of the customer this is', () => {
  it('counts the order itself and every earlier one', async () => {
    const t = await seed()
    const second = await call(appRouter.orders.get, { id: t.made }, { context: t.context })
    expect(second).toMatchObject({ customerOrders: 2, customerOrderNumber: 2 })
    const first = await call(appRouter.orders.get, { id: t.old }, { context: t.context })
    expect(first).toMatchObject({ customerOrders: 2, customerOrderNumber: 1 })
  })

  it('counts an order placed here, whose time has microseconds', async () => {
    const t = await seed()
    await owner.execute(
      // The shop's own clock keeps microseconds; a JS Date does not.
      `update "order" set placed_at = date_trunc('milliseconds', placed_at) + interval '7 microseconds' where id = '${t.made}'`,
    )
    const o = await call(appRouter.orders.get, { id: t.made }, { context: t.context })
    expect(o?.customerOrderNumber).toBe(2)
  })
})
