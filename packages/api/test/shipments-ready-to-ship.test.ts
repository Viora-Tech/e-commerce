import { createMerchantAuth } from '@commerce/auth'
import {
  address,
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  location,
  order,
  orderLine,
  product,
  shipment,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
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

async function merchant(email: string, slug: string) {
  const headers = await signIn(email)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({ slug, name: slug, organizationId: org?.id as string })
    .returning()
  return {
    ctx: { db: app, auth, headers, notifications: { add: async () => undefined } } as ApiContext,
    storeId: s?.id as string,
  }
}

async function seedAddress(storeId: string, pincode = '110001') {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Priya Sharma',
      line1: '1 MG Road',
      city: 'Delhi',
      stateCode: 'DL',
      pincode,
      phone: '9999999999',
    })
    .returning()
  return a?.id as string
}

async function seedOrderWithLines(
  storeId: string,
  overrides: Partial<typeof order.$inferInsert>,
  lines: { quantity: number; preorder?: boolean; requiresShipping?: boolean }[],
) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: `p-${crypto.randomUUID()}`, title: 'Pad' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Default', pricePaise: 1000 })
    .returning()
  const addressId = await seedAddress(storeId)
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: overrides.number ?? 1,
      subtotalPaise: 1000,
      totalPaise: 1000,
      shippingAddressId: addressId,
      ...overrides,
    })
    .returning()
  const id = o?.id as string
  for (const line of lines) {
    await owner.insert(orderLine).values({
      storeId,
      orderId: id,
      variantId: v?.id as string,
      quantity: line.quantity,
      unitPricePaise: 1000,
      preorder: line.preorder ?? false,
      requiresShipping: line.requiresShipping ?? true,
    })
  }
  return id
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('shipments.readyToShip', () => {
  it('lists only paid, unfulfilled/partial, non-cancelled, non-held orders', async () => {
    const m = await merchant('ready@example.com', 'ready')
    const shouldShow = await seedOrderWithLines(
      m.storeId,
      { number: 1, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' },
      [{ quantity: 2 }, { quantity: 3 }],
    )
    const partial = await seedOrderWithLines(
      m.storeId,
      { number: 2, paymentStatus: 'partially_paid', fulfillmentStatus: 'partially_fulfilled' },
      [{ quantity: 1, preorder: true }],
    )
    await seedOrderWithLines(
      m.storeId,
      { number: 3, paymentStatus: 'unpaid', fulfillmentStatus: 'unfulfilled' },
      [{ quantity: 1 }],
    )
    await seedOrderWithLines(
      m.storeId,
      { number: 4, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled' },
      [{ quantity: 1 }],
    )
    await seedOrderWithLines(
      m.storeId,
      { number: 5, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled', status: 'cancelled' },
      [{ quantity: 1 }],
    )
    await seedOrderWithLines(
      m.storeId,
      {
        number: 6,
        paymentStatus: 'paid',
        fulfillmentStatus: 'unfulfilled',
        tags: ['hold'],
      },
      [{ quantity: 1 }],
    )
    // Hold fulfilment (an automation's step): its parcel is held until released.
    const held = await seedOrderWithLines(
      m.storeId,
      { number: 7, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' },
      [{ quantity: 1 }],
    )
    const [loc] = await owner
      .insert(location)
      .values({ storeId: m.storeId, name: 'Main' })
      .returning()
    await owner.insert(fulfillmentOrder).values({
      storeId: m.storeId,
      orderId: held,
      locationId: loc?.id as string,
      heldAt: new Date(),
      holdReason: 'Risky COD',
    })

    const r = await call(
      appRouter.shipments.readyToShip,
      { page: 1, perPage: 50 },
      { context: m.ctx },
    )
    expect(r.total).toBe(2)
    const ids = r.items.map((i) => i.orderId).sort()
    expect(ids).toEqual([partial, shouldShow].sort())

    const full = r.items.find((i) => i.orderId === shouldShow)
    expect(full).toMatchObject({ orderNumber: 1, itemsCount: 5, isPreorder: false, city: 'Delhi' })

    const preorderRow = r.items.find((i) => i.orderId === partial)
    expect(preorderRow).toMatchObject({ orderNumber: 2, itemsCount: 1, isPreorder: true })
  })

  it('leaves out orders with nothing to ship, and counts only the units that ship', async () => {
    const m = await merchant('noship@example.com', 'noship')
    await seedOrderWithLines(
      m.storeId,
      { number: 1, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' },
      [{ quantity: 1, requiresShipping: false }],
    )
    const mixed = await seedOrderWithLines(
      m.storeId,
      { number: 2, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' },
      [{ quantity: 2 }, { quantity: 1, requiresShipping: false }],
    )
    const r = await call(
      appRouter.shipments.readyToShip,
      { page: 1, perPage: 50 },
      { context: m.ctx },
    )
    expect(r.items.map((i) => [i.orderId, i.itemsCount])).toEqual([[mixed, 2]])
  })

  it('leaves out a packed order whose labels were all cancelled, as the Orders pill does (7 Dec 2026)', async () => {
    const m = await merchant('rebook@example.com', 'rebook')
    // Cancelling unpacks (#2531): still packed with only cancelled labels means packed by hand.
    const packedByHand = await seedOrderWithLines(
      m.storeId,
      { number: 1, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled' },
      [{ quantity: 1 }],
    )
    const rebooked = await seedOrderWithLines(
      m.storeId,
      { number: 2, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled' },
      [{ quantity: 1 }],
    )
    // A reshipped lost parcel: the recompute puts the order back to unfulfilled.
    const reshipped = await seedOrderWithLines(
      m.storeId,
      { number: 3, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' },
      [{ quantity: 1 }],
    )
    await owner.insert(shipment).values([
      {
        storeId: m.storeId,
        orderId: packedByHand,
        provider: 'fake',
        waybill: 'C1',
        status: 'cancelled',
      },
      {
        storeId: m.storeId,
        orderId: rebooked,
        provider: 'fake',
        waybill: 'C2',
        status: 'cancelled',
      },
      { storeId: m.storeId, orderId: rebooked, provider: 'fake', waybill: 'L2', status: 'created' },
      {
        storeId: m.storeId,
        orderId: reshipped,
        provider: 'fake',
        waybill: 'L3',
        status: 'lost',
        reshippedAt: new Date(),
      },
    ])
    const r = await call(
      appRouter.shipments.readyToShip,
      { page: 1, perPage: 50 },
      { context: m.ctx },
    )
    expect(r.items.map((i) => i.orderId)).toEqual([reshipped])
    // The sidebar pill counts the same orders.
    expect(await call(appRouter.orders.toShipCount, undefined, { context: m.ctx })).toBe(1)
  })

  it('lists one row per open parcel: Part 2 of 2 with its items, Part 1 shipped and why it waits', async () => {
    const m = await merchant('parts@example.com', 'parts')
    const orderId = await seedOrderWithLines(
      m.storeId,
      { number: 1042, paymentStatus: 'paid', fulfillmentStatus: 'partially_fulfilled' },
      [{ quantity: 1 }, { quantity: 1, preorder: true }],
    )
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, orderId))
    const [shippedLine, waitingLine] = [
      lines.find((l) => !l.preorder),
      lines.find((l) => l.preorder),
    ]
    await owner
      .update(orderLine)
      .set({ title: 'Mouse Skates', preorderShipDate: new Date('2026-10-22T06:00:00Z') })
      .where(eq(orderLine.id, waitingLine?.id as string))
    const [loc] = await owner
      .insert(location)
      .values({ storeId: m.storeId, name: 'Main' })
      .returning()
    const [one, two] = await owner
      .insert(fulfillmentOrder)
      .values([
        {
          storeId: m.storeId,
          orderId,
          locationId: loc?.id as string,
          position: 1,
          status: 'fulfilled',
        },
        { storeId: m.storeId, orderId, locationId: loc?.id as string, position: 2, status: 'open' },
      ])
      .returning()
    await owner.insert(fulfillmentOrderLine).values([
      {
        storeId: m.storeId,
        fulfillmentOrderId: one?.id as string,
        orderLineId: shippedLine?.id as string,
        quantity: 1,
        fulfilledQuantity: 1,
      },
      {
        storeId: m.storeId,
        fulfillmentOrderId: two?.id as string,
        orderLineId: waitingLine?.id as string,
        quantity: 1,
      },
    ])
    const shippedAt = new Date('2026-10-15T06:00:00Z')
    await owner.insert(shipment).values({
      storeId: m.storeId,
      orderId,
      fulfillmentOrderId: one?.id as string,
      provider: 'fake',
      waybill: 'P1',
      status: 'in_transit',
      createdAt: shippedAt,
    })

    const r = await call(
      appRouter.shipments.readyToShip,
      { page: 1, perPage: 50 },
      { context: m.ctx },
    )
    expect(r.total).toBe(1)
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({
      id: two?.id,
      orderId,
      fulfillmentOrderId: two?.id,
      itemsCount: 1,
      part: { n: 2, of: 2 },
      shippedPart: { n: 1, at: shippedAt },
      items: [{ title: 'Mouse Skates', quantity: 1 }],
      waiting: { kind: 'preorder', on: '2026-10-22' },
    })
    const counts = await call(appRouter.shipments.counts, undefined, { context: m.ctx })
    expect(counts.toBook).toBe(1)
  })

  it('paginates and never shows another store’s orders', async () => {
    const a = await merchant('ready-a@example.com', 'ready-a')
    const b = await merchant('ready-b@example.com', 'ready-b')
    for (let i = 1; i <= 3; i++) {
      await seedOrderWithLines(
        a.storeId,
        { number: i, paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled' },
        [{ quantity: 1 }],
      )
    }
    const page1 = await call(
      appRouter.shipments.readyToShip,
      { page: 1, perPage: 2 },
      { context: a.ctx },
    )
    expect(page1.total).toBe(3)
    expect(page1.items).toHaveLength(2)
    const page2 = await call(
      appRouter.shipments.readyToShip,
      { page: 2, perPage: 2 },
      { context: a.ctx },
    )
    expect(page2.items).toHaveLength(1)

    const crossStore = await call(
      appRouter.shipments.readyToShip,
      { page: 1, perPage: 50 },
      { context: b.ctx },
    )
    expect(crossStore.total).toBe(0)
  })
})
