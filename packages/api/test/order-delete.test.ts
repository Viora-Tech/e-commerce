/** SOURCE OF TRUTH: "Delete order" — WHAT covers `orders.deleteOrder`: a cancelled order goes with every row hanging off it and an activity row stays; open orders, a wrong number, an issued GST invoice and non-owners are refused / WHY owner, 12 Dec 2026: delete only what is valid, owner-only, never a GST record */
import { createMerchantAuth } from '@commerce/auth'
import {
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  location,
  notification,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  product,
  refund,
  role,
  shipment,
  store,
  storeActivity,
  storeMember,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { and, eq, sql } from 'drizzle-orm'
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

/** A store with its owner signed in, the system roles seeded and one variant in stock. */
async function seed() {
  const headers = await signIn('owner@example.com')
  const org = await auth.api.createOrganization({
    headers,
    body: { name: 'delete-order', slug: 'delete-order' },
  })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [s] = await owner
    .insert(store)
    .values({ slug: 'delete-order', name: 'Test store', organizationId })
    .returning()
  const storeId = s?.id as string
  await call(appRouter.staff.me, {}, { context: ctx(headers) })
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Black', pricePaise: 1000 })
    .returning()
  const [loc] = await owner
    .insert(location)
    .values({ storeId, name: 'Warehouse', isDefault: true })
    .returning()
  return {
    headers,
    organizationId,
    storeId,
    variantId: v?.id as string,
    locationId: loc?.id as string,
  }
}

type Seeded = Awaited<ReturnType<typeof seed>>

/** A placed order with a line, a captured payment, a refund, a parcel, a shipment and a note. */
async function seedOrder(
  s: Seeded,
  number: number,
  status: 'open' | 'cancelled' | 'completed' = 'cancelled',
) {
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.storeId,
      number,
      subtotalPaise: 1000,
      totalPaise: 1000,
      status,
      email: 'shopper@example.com',
    })
    .returning()
  const orderId = o?.id as string
  const [line] = await owner
    .insert(orderLine)
    .values({
      storeId: s.storeId,
      orderId,
      variantId: s.variantId,
      quantity: 1,
      unitPricePaise: 1000,
    })
    .returning()
  const [pay] = await owner
    .insert(payment)
    .values({
      storeId: s.storeId,
      orderId,
      provider: 'razorpay',
      providerRef: `ref_${number}`,
      status: 'captured',
      amountPaise: 1000,
    })
    .returning()
  await owner.insert(refund).values({
    storeId: s.storeId,
    orderId,
    paymentId: pay?.id as string,
    amountPaise: 1000,
    status: 'processed',
  })
  const [fo] = await owner
    .insert(fulfillmentOrder)
    .values({ storeId: s.storeId, orderId, locationId: s.locationId })
    .returning()
  await owner.insert(fulfillmentOrderLine).values({
    storeId: s.storeId,
    fulfillmentOrderId: fo?.id as string,
    orderLineId: line?.id as string,
    quantity: 1,
  })
  await owner.insert(shipment).values({
    storeId: s.storeId,
    orderId,
    fulfillmentOrderId: fo?.id as string,
    provider: 'fake',
    waybill: `W${number}`,
  })
  await owner
    .insert(orderNote)
    .values({ storeId: s.storeId, orderId, body: 'note', author: 'Staff' })
  await owner.insert(notification).values({
    storeId: s.storeId,
    orderId,
    channel: 'email',
    template: 'order_confirmation',
    to: 'shopper@example.com',
    status: 'sent',
  })
  await owner
    .insert(outboxEvent)
    .values({ storeId: s.storeId, type: 'order.placed', payload: { orderId } })
  return orderId
}

/** A GST document on the order: an unnumbered queue draft, or an issued numbered tax invoice. */
async function seedInvoice(
  storeId: string,
  orderId: string,
  doc: { status: 'draft' | 'issued'; number?: string },
) {
  await owner.execute(sql`
    insert into invoice (id, store_id, order_id, kind, status, number, snapshot, buyer_name,
      taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise)
    values (gen_random_uuid(), ${storeId}, ${orderId}, 'tax_invoice', ${doc.status}, ${doc.number ?? null},
      '{}'::jsonb, 'Shopper', 847, 76, 77, 0, 1000)`)
}

async function rowsFor(orderId: string) {
  const counts = await owner.execute<{ n: number }>(sql`
    select (
      (select count(*) from "order" where id = ${orderId}) +
      (select count(*) from order_line where order_id = ${orderId}) +
      (select count(*) from payment where order_id = ${orderId}) +
      (select count(*) from refund where order_id = ${orderId}) +
      (select count(*) from fulfillment_order where order_id = ${orderId}) +
      (select count(*) from shipment where order_id = ${orderId}) +
      (select count(*) from order_note where order_id = ${orderId}) +
      (select count(*) from notification where order_id = ${orderId}) +
      (select count(*) from invoice where order_id = ${orderId}) +
      (select count(*) from outbox_event where payload->>'orderId' = ${orderId}::text)
    )::int as n`)
  return counts[0]?.n ?? -1
}

/** Signs a second member in with one of the store's system roles. */
async function member(s: Seeded, email: string, slug: 'admin' | 'staff') {
  const headers = await signIn(email)
  const userId = (await auth.api.getSession({ headers }))?.user.id as string
  await auth.api.addMember({
    body: { userId, role: 'member', organizationId: s.organizationId },
  })
  await auth.api.setActiveOrganization({
    headers,
    body: { organizationId: s.organizationId },
  })
  const [r] = await owner
    .select()
    .from(role)
    .where(and(eq(role.storeId, s.storeId), eq(role.slug, slug)))
  const roleId = r?.id as string
  const mine = and(eq(storeMember.storeId, s.storeId), eq(storeMember.userId, userId))
  const [existing] = await owner.select().from(storeMember).where(mine)
  if (existing) await owner.update(storeMember).set({ roleId }).where(mine)
  else await owner.insert(storeMember).values({ storeId: s.storeId, userId, roleId })
  return headers
}

describe('orders.deleteOrder', () => {
  it('deletes a cancelled order with every row hanging off it and logs who did it', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 2573)
    const keep = await seedOrder(s, 2574)
    await seedInvoice(s.storeId, orderId, { status: 'draft' })
    expect(await rowsFor(orderId)).toBe(10)

    const res = await call(
      appRouter.orders.deleteOrder,
      { id: orderId, confirmNumber: 2573 },
      { context: ctx(s.headers) },
    )
    expect(res).toEqual({ deleted: true, number: 2573 })
    expect(await rowsFor(orderId)).toBe(0)
    // Another order is untouched.
    expect(await rowsFor(keep)).toBe(9)

    const log = await owner
      .select()
      .from(storeActivity)
      .where(eq(storeActivity.action, 'orders.deleteOrder'))
    expect(log).toHaveLength(1)
    expect(log[0]?.resourceId).toBe(orderId)
    expect(log[0]?.actorEmail).toBe('owner@example.com')
    expect(log[0]?.summary).toContain('#2573')
    expect(JSON.stringify(log[0]?.changes)).toContain('2573')
  })

  it('refuses an open order', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 10, 'open')
    await expect(
      call(
        appRouter.orders.deleteOrder,
        { id: orderId, confirmNumber: 10 },
        { context: ctx(s.headers) },
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(await rowsFor(orderId)).toBe(9)
  })

  it('deletes an archived completed order too', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 11, 'completed')
    await owner.update(order).set({ archivedAt: new Date() }).where(eq(order.id, orderId))
    await call(
      appRouter.orders.deleteOrder,
      { id: orderId, confirmNumber: 11 },
      { context: ctx(s.headers) },
    )
    expect(await rowsFor(orderId)).toBe(0)
  })

  it('refuses a wrong order number', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 12)
    await expect(
      call(
        appRouter.orders.deleteOrder,
        { id: orderId, confirmNumber: 21 },
        { context: ctx(s.headers) },
      ),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Type the order number 12 to delete it.',
    })
    expect(await rowsFor(orderId)).toBe(9)
  })

  it('refuses while an issued GST invoice stands', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 13)
    await seedInvoice(s.storeId, orderId, { status: 'issued', number: 'INV-1' })
    await expect(
      call(
        appRouter.orders.deleteOrder,
        { id: orderId, confirmNumber: 13 },
        { context: ctx(s.headers) },
      ),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Void its GST invoice with a credit note first.',
    })
    expect(await rowsFor(orderId)).toBe(10)
  })

  it('refuses an order with a delivery challan, a cancelled one too: its number is used', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 15)
    await owner.execute(sql`
      insert into delivery_challan (id, store_id, order_id, number, fy_start_year, seq, status, snapshot, value_paise)
      values (gen_random_uuid(), ${s.storeId}, ${orderId}, 'DC/26-27/0001', 2026, 1, 'cancelled', '{}'::jsonb, 1000)`)
    await expect(
      call(
        appRouter.orders.deleteOrder,
        { id: orderId, confirmNumber: 15 },
        { context: ctx(s.headers) },
      ),
    ).rejects.toThrow('DC/26-27/0001')
    expect(await rowsFor(orderId)).toBe(9)
  })

  it('refuses staff and administrators: only the owner holds orders.delete', async () => {
    const s = await seed()
    const orderId = await seedOrder(s, 14)
    for (const [email, slug] of [
      ['staff@example.com', 'staff'],
      ['admin@example.com', 'admin'],
    ] as const) {
      const headers = await member(s, email, slug)
      await expect(
        call(
          appRouter.orders.deleteOrder,
          { id: orderId, confirmNumber: 14 },
          { context: ctx(headers) },
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }
    expect(await rowsFor(orderId)).toBe(9)
  })
})
