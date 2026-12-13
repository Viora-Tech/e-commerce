/** SOURCE OF TRUTH: Claw Gears #2573 on the admin — WHAT covers `orders.cancel` (Refund: Later) and `orders.deleteOrder` on an order whose payment, parcel, outbox events, GST queue draft, note and notification were written under another store by the 10 Dec 2026 webhook bug / WHY live gave a bare 500 on cancel (13 Dec 2026); the merchant must be able to cancel with no refund and then delete it */
import { createMerchantAuth } from '@commerce/auth'
import {
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  inventoryLevel,
  location,
  notification,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  product,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { eq, sql } from 'drizzle-orm'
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

/**
 * Claw (the owner signed in on it) and Waimers. Claw's paid, unfulfilled order #2573 has its
 * line in Claw; its Razorpay payment, its parcel (written by `convertCheckoutDraft` inside
 * Waimers' webhook transaction), `order.paid` event, GST queue draft, note and notification sit
 * in Waimers, as on live.
 */
async function seed(opts: {
  mixed: boolean
  /** Where the parcel ships from: a Claw location (live: routing found Claw's stock) or not. */
  parcelAt?: 'claw' | 'other'
}) {
  const headers = await signIn('owner@example.com')
  const org = await auth.api.createOrganization({
    headers,
    body: { name: 'claw', slug: 'claw' },
  })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [claw] = await owner
    .insert(store)
    .values({ slug: 'claw', name: 'Claw Gears', organizationId })
    .returning()
  const [waimers] = await owner
    .insert(store)
    .values({ slug: 'waimers', name: 'Waimers' })
    .returning()
  const clawId = claw?.id as string
  const waimersId = waimers?.id as string
  const other = opts.mixed ? waimersId : clawId
  await call(appRouter.staff.me, {}, { context: ctx(headers) })
  const [p] = await owner
    .insert(product)
    .values({ storeId: clawId, handle: 'skates', title: 'Skates', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId: clawId, productId: p?.id as string, title: 'Default', pricePaise: 39_900 })
    .returning()
  const [home] = await owner
    .insert(location)
    .values({ storeId: clawId, name: 'Claw home', isDefault: true })
    .returning()
  const [otherLoc] = opts.mixed
    ? await owner
        .insert(location)
        .values({ storeId: waimersId, name: 'Waimers home', isDefault: true })
        .returning()
    : [home]
  const parcelLoc = opts.parcelAt === 'other' ? otherLoc : home
  // One unit held for the order where it ships from.
  await owner.insert(inventoryLevel).values({
    storeId: parcelLoc?.storeId as string,
    variantId: v?.id as string,
    locationId: parcelLoc?.id as string,
    onHand: 5,
    reserved: 1,
  })
  const [o] = await owner
    .insert(order)
    .values({
      storeId: clawId,
      number: 2573,
      status: 'open',
      email: 'shopper@example.com',
      subtotalPaise: 39_900,
      totalPaise: 39_900,
      paymentMethod: 'razorpay',
      paymentStatus: 'paid',
      checkoutPaidAt: new Date(),
    })
    .returning()
  const orderId = o?.id as string
  const [line] = await owner
    .insert(orderLine)
    .values({
      storeId: clawId,
      orderId,
      variantId: v?.id as string,
      quantity: 1,
      unitPricePaise: 39_900,
    })
    .returning()
  await owner.insert(payment).values({
    storeId: other,
    orderId,
    provider: 'razorpay',
    providerRef: 'order_UAMMi0ODRgcdta',
    providerPaymentId: 'pay_UAMNlvlGeG7Jom',
    amountPaise: 39_900,
    status: 'captured',
  })
  const [fo] = await owner
    .insert(fulfillmentOrder)
    .values({ storeId: other, orderId, locationId: parcelLoc?.id as string, position: 1 })
    .returning()
  await owner.insert(fulfillmentOrderLine).values({
    storeId: other,
    fulfillmentOrderId: fo?.id as string,
    orderLineId: line?.id as string,
    quantity: 1,
  })
  await owner
    .insert(outboxEvent)
    .values({ storeId: other, type: 'order.paid', payload: { orderId } })
  await owner.execute(sql`
    insert into invoice (id, store_id, order_id, fulfillment_order_id, kind, status, snapshot,
      buyer_name, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise)
    values (gen_random_uuid(), ${other}, ${orderId}, ${fo?.id}, 'tax_invoice', 'draft', '{}'::jsonb,
      'Shopper', 33814, 3043, 3043, 0, 39900)`)
  await owner
    .insert(orderNote)
    .values({ storeId: other, orderId, body: 'Payment captured', author: 'system' })
  await owner.insert(notification).values({
    storeId: other,
    orderId,
    channel: 'email',
    template: 'order_confirmation',
    to: 'shopper@example.com',
    status: 'failed',
  })
  return { headers, clawId, waimersId, orderId, variantId: v?.id as string }
}

async function rowsFor(orderId: string) {
  const counts = await owner.execute<{ n: number }>(sql`
    select (
      (select count(*) from "order" where id = ${orderId}) +
      (select count(*) from order_line where order_id = ${orderId}) +
      (select count(*) from payment where order_id = ${orderId}) +
      (select count(*) from refund where order_id = ${orderId}) +
      (select count(*) from fulfillment_order where order_id = ${orderId}) +
      (select count(*) from order_note where order_id = ${orderId}) +
      (select count(*) from notification where order_id = ${orderId}) +
      (select count(*) from invoice where order_id = ${orderId}) +
      (select count(*) from outbox_event where payload->>'orderId' = ${orderId}::text)
    )::int as n`)
  return counts[0]?.n ?? -1
}

const cancelInput = (orderId: string, refund: 'none' | 'manual' | 'original') => ({
  orderId,
  reason: 'Served through Waimers #2579',
  restock: true,
  notifyCustomer: false,
  refund,
})

async function reservedNow(variantId: string) {
  const rows = await owner
    .select({ reserved: inventoryLevel.reserved })
    .from(inventoryLevel)
    .where(eq(inventoryLevel.variantId, variantId))
  return rows.map((r) => r.reserved)
}

describe.each([
  ['all rows in Claw', { mixed: false }],
  ['rows in Waimers, parcel at a Claw location (live)', { mixed: true, parcelAt: 'claw' }],
  ['rows in Waimers, parcel at a Waimers location', { mixed: true, parcelAt: 'other' }],
] as const)('Claw #2573, %s', (_name, opts) => {
  it('cancels with Refund: Later, then deletes the order and every row of it', async () => {
    const s = await seed(opts)
    const cancelled = await call(appRouter.orders.cancel, cancelInput(s.orderId, 'none'), {
      context: ctx(s.headers),
    })
    expect(cancelled.status).toBe('cancelled')
    const [p] = await owner.select().from(payment).where(eq(payment.orderId, s.orderId))
    expect(p?.status).toBe('captured')
    // Still the one parcel the webhook wrote: no second set written in Claw.
    const parcels = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, s.orderId))
    expect(parcels).toHaveLength(1)
    if ('parcelAt' in opts && opts.parcelAt === 'other') {
      // Ships from another store's location: left as it was, its stock untouched.
      expect(parcels[0]?.storeId).toBe(s.waimersId)
      expect(await reservedNow(s.variantId)).toEqual([1])
    } else {
      // In Claw (came home when it was elsewhere), cancelled, its held unit back on sale.
      expect(parcels[0]?.storeId).toBe(s.clawId)
      expect(parcels[0]?.status).toBe('cancelled')
      expect(await reservedNow(s.variantId)).toEqual([0])
    }

    const res = await call(
      appRouter.orders.deleteOrder,
      { id: s.orderId, confirmNumber: 2573 },
      { context: ctx(s.headers) },
    )
    expect(res).toEqual({ deleted: true, number: 2573 })
    expect(await rowsFor(s.orderId)).toBe(0)
  })
})

describe('Claw #2573, payment in Waimers', () => {
  it('refuses a refund with a clear BAD_REQUEST, changing nothing', async () => {
    const s = await seed({ mixed: true })
    for (const route of ['manual', 'original'] as const) {
      await expect(
        call(appRouter.orders.cancel, cancelInput(s.orderId, route), {
          context: ctx(s.headers),
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: "This order's payment belongs to another store; choose Refund: Later",
      })
    }
    const [o] = await owner.select().from(order).where(eq(order.id, s.orderId))
    expect(o?.status).toBe('open')
  })

  it('refuses to delete while a numbered GST document of it sits in the other store', async () => {
    const s = await seed({ mixed: true })
    await call(appRouter.orders.cancel, cancelInput(s.orderId, 'none'), {
      context: ctx(s.headers),
    })
    await owner.execute(sql`update invoice set number = 'WMR/25-26/0001', status = 'issued'
      where order_id = ${s.orderId}`)
    await expect(
      call(
        appRouter.orders.deleteOrder,
        { id: s.orderId, confirmNumber: 2573 },
        { context: ctx(s.headers) },
      ),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message:
        "This order has a numbered GST document saved under another of your stores, so it can't be deleted here. Archive it instead.",
    })
    expect(await rowsFor(s.orderId)).toBeGreaterThan(0)
  })

  it("the helpers do nothing for a store that is not the transaction's", async () => {
    const s = await seed({ mixed: true })
    // Waimers' transaction naming Claw's store: no names, nothing adopted, purge refused.
    const run = (q: ReturnType<typeof sql>) =>
      app.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.store_id', ${s.waimersId}, true)`)
        return tx.execute(q)
      })
    const names = await run(
      sql`select order_rows_elsewhere(${s.clawId}::uuid, ${s.orderId}::uuid) as v`,
    )
    expect(names[0]?.v).toEqual([])
    const left = await run(
      sql`select adopt_order_parcels(${s.clawId}::uuid, ${s.orderId}::uuid) as v`,
    )
    expect(left[0]?.v).toBe(0)
    await expect(
      run(sql`select purge_order_rows_elsewhere(${s.clawId}::uuid, ${s.orderId}::uuid)`),
    ).rejects.toThrow()
    const [fo] = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, s.orderId))
    expect(fo?.storeId).toBe(s.waimersId)
  })
})

describe('the other store is untouched', () => {
  it("never deletes the other store's rows of its own orders", async () => {
    const s = await seed({ mixed: true })
    const [w] = await owner
      .insert(order)
      .values({
        storeId: s.waimersId,
        number: 2579,
        status: 'open',
        email: 'shopper@example.com',
        subtotalPaise: 39_900,
        totalPaise: 39_900,
      })
      .returning()
    await owner.insert(payment).values({
      storeId: s.waimersId,
      orderId: w?.id as string,
      provider: 'razorpay',
      providerRef: 'order_waimers',
      amountPaise: 39_900,
      status: 'captured',
    })
    await call(appRouter.orders.cancel, cancelInput(s.orderId, 'none'), {
      context: ctx(s.headers),
    })
    await call(
      appRouter.orders.deleteOrder,
      { id: s.orderId, confirmNumber: 2573 },
      { context: ctx(s.headers) },
    )
    expect(await rowsFor(w?.id as string)).toBe(2)
  })
})
