import { createMerchantAuth } from '@commerce/auth'
import {
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  inventoryLevel,
  location,
  order,
  orderLine,
  product,
  role,
  rolePermission,
  store,
  storeMember,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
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
const ctx = (headers: Headers): ApiContext => ({
  db: app,
  auth,
  headers,
  notifications: { add: async () => undefined },
})
const one = <T>(rows: T[]): T => {
  const [row] = rows
  if (!row) throw new Error('seed')
  return row
}

/** A store with one order in two parcels of one item each, both on the shelf. */
async function seed(slug: string) {
  const headers = await signIn(`${slug}@example.com`)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const storeId = one(
    await owner.insert(store).values({ slug, name: slug, organizationId }).returning(),
  ).id
  const locationId = one(
    await owner
      .insert(location)
      .values({ storeId, name: 'Main', isDefault: true, fulfilsOnlineOrders: true })
      .returning(),
  ).id
  const orderId = one(
    await owner
      .insert(order)
      .values({ storeId, number: 1, status: 'open', subtotalPaise: 2000, totalPaise: 2000 })
      .returning(),
  ).id
  const parcelIds: string[] = []
  for (const position of [1, 2]) {
    const productId = one(
      await owner
        .insert(product)
        .values({ storeId, handle: `p${position}`, title: `Item ${position}` })
        .returning(),
    ).id
    const variantId = one(
      await owner
        .insert(variant)
        .values({ storeId, productId, title: 'Default', pricePaise: 1000 })
        .returning(),
    ).id
    await owner
      .insert(inventoryLevel)
      .values({ storeId, variantId, locationId, onHand: 1, reserved: 1 })
    const orderLineId = one(
      await owner
        .insert(orderLine)
        .values({ storeId, orderId, variantId, quantity: 1, unitPricePaise: 1000 })
        .returning(),
    ).id
    const status = position === 1 ? 'open' : 'on_hold'
    const fulfillmentOrderId = one(
      await owner
        .insert(fulfillmentOrder)
        .values({ storeId, orderId, locationId, position, status })
        .returning(),
    ).id
    await owner
      .insert(fulfillmentOrderLine)
      .values({ storeId, fulfillmentOrderId, orderLineId, quantity: 1 })
    parcelIds.push(fulfillmentOrderId)
  }
  return { headers, organizationId, storeId, orderId, parcelIds }
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('shipments.joinParcels', () => {
  it('joins what orders.get offers; the order then reads as one parcel', async () => {
    const s = await seed('join-a')
    const context = ctx(s.headers)
    const before = await call(appRouter.orders.get, { id: s.orderId }, { context })
    expect(before?.partShipping?.shipTogether).toEqual(s.parcelIds)

    const input = { orderId: s.orderId, fulfillmentOrderIds: s.parcelIds }
    const joined = await call(appRouter.shipments.joinParcels, input, { context })
    expect(joined).toEqual({ parcelId: s.parcelIds[0] })

    const after = await call(appRouter.orders.get, { id: s.orderId }, { context })
    expect(after?.partShipping).toBeNull()
    expect(after?.parcels.map((p) => [p.id, p.status, p.lines.length])).toEqual([
      [s.parcelIds[0], 'open', 2],
    ])
    // A second click is told so, and changes nothing.
    await expect(call(appRouter.shipments.joinParcels, input, { context })).rejects.toThrow(
      /no longer exists/,
    )
  })

  it('needs the fulfil orders permission, and never reaches another store’s order', async () => {
    const s = await seed('join-b')
    const input = { orderId: s.orderId, fulfillmentOrderIds: s.parcelIds }
    const other = await seed('join-c')
    await expect(
      call(appRouter.shipments.joinParcels, input, { context: ctx(other.headers) }),
    ).rejects.toThrow()

    await call(appRouter.staff.me, {}, { context: ctx(s.headers) })
    const headers = await signIn('helper@example.com')
    const userId = (await auth.api.getSession({ headers }))?.user.id as string
    await auth.api.addMember({
      body: { userId, role: 'member', organizationId: s.organizationId },
    })
    await auth.api.setActiveOrganization({
      headers,
      body: { organizationId: s.organizationId },
    })
    const staff = one(
      await owner
        .select()
        .from(role)
        .where(and(eq(role.storeId, s.storeId), eq(role.slug, 'staff'))),
    )
    await owner.delete(storeMember).where(eq(storeMember.userId, userId))
    await owner.insert(storeMember).values({ storeId: s.storeId, userId, roleId: staff.id })
    await owner
      .delete(rolePermission)
      .where(
        and(eq(rolePermission.roleId, staff.id), eq(rolePermission.permission, 'orders.fulfil')),
      )
    await expect(
      call(appRouter.shipments.joinParcels, input, { context: ctx(headers) }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const rows = await owner.select().from(fulfillmentOrder)
    expect(rows.some((r) => r.status === 'cancelled')).toBe(false)
  })
})
