import { createMerchantAuth } from '@commerce/auth'
import {
  address,
  createDb,
  inventoryLevel,
  order,
  orderLine,
  payment,
  product,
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
  return { ctx: ctx(headers), headers, storeId: s?.id as string, orgId: org?.id as string }
}

/** A delivered, paid (manual UPI) order of two pads. */
async function seedOrder(storeId: string) {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Asha',
      line1: '12 MG Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      phone: '9999999999',
    })
    .returning()
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'pad', title: 'Pad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Large', pricePaise: 100_000 })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 901,
      status: 'open',
      paymentMethod: 'manual',
      subtotalPaise: 200_000,
      totalPaise: 200_000,
      email: 'asha@example.com',
      shippingAddressId: a?.id,
      deliveredAt: new Date(),
    })
    .returning()
  const [line] = await owner
    .insert(orderLine)
    .values({
      storeId,
      orderId: o?.id as string,
      variantId: v?.id as string,
      title: 'Pad',
      variantTitle: 'Large',
      quantity: 2,
      fulfilledQuantity: 2,
      unitPricePaise: 100_000,
    })
    .returning()
  await owner.insert(payment).values({
    storeId,
    orderId: o?.id as string,
    provider: 'manual',
    providerRef: 'ref_1',
    status: 'captured',
    amountPaise: 200_000,
  })
  return { orderId: o?.id as string, lineId: line?.id as string }
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const WARRANTY = {
  enabled: true,
  length: 24,
  unit: 'months' as const,
  askSerial: true,
  proof: { photos: true, video: true, invoice: false },
  limit: { enabled: false, claims: 3, months: 12 },
}
const policyInput = {
  enabled: true,
  windowDays: 7,
  reasons: ['damaged' as const],
  restockAutomatically: true,
  refundMethod: 'original' as const,
}

describe('aftercare router', () => {
  it('is off by default, and a save that leaves the rules out keeps them', async () => {
    const m = await merchant('a@example.com', 'aftercare-a')
    const read = { context: m.ctx }
    expect(await call(appRouter.aftercare.summary, undefined, read)).toEqual({
      exchanges: false,
      warranty: false,
      waitingBrands: 0,
    })
    await call(appRouter.returns.savePolicy, { ...policyInput, warranty: WARRANTY }, read)
    const after = await call(appRouter.returns.savePolicy, policyInput, read)
    expect(after.warranty).toEqual(WARRANTY)
  })

  it('opens one claim per faulty piece, all or none', async () => {
    const m = await merchant('many@example.com', 'aftercare-many')
    const { orderId, lineId } = await seedOrder(m.storeId)
    const context = { context: m.ctx }
    await call(appRouter.returns.savePolicy, { ...policyInput, warranty: WARRANTY }, context)
    const item = (serialNumber: string) => ({
      orderLineId: lineId,
      problem: 'not_on' as const,
      serialNumber,
    })
    const create = (n: number) =>
      call(
        appRouter.aftercare.createClaims,
        { orderId, back: 'here', items: Array.from({ length: n }, (_, i) => item(`S${i}`)) },
        context,
      )
    // Two were bought, so three cannot be faulty: nothing is kept.
    await expect(create(3)).rejects.toThrow()
    expect((await call(appRouter.returns.list, { kind: 'warranty' }, context)).items).toEqual([])
    const made = await create(2)
    expect(new Set(made.map((c) => c.label)).size).toBe(2)
    const list = await call(appRouter.returns.list, { kind: 'warranty' }, context)
    expect(list.items.map((r) => r.status)).toEqual(['received', 'received'])
    const card = await call(appRouter.returns.forOrder, { orderId }, context)
    expect(card?.returns).toHaveLength(2)
    expect(card?.returns[0]).toMatchObject({ condition: 'damaged', newOrder: null })
  })

  it('takes a claim by phone through test and free replacement, with no GST paper', async () => {
    const m = await merchant('b@example.com', 'aftercare-b')
    const { orderId, lineId } = await seedOrder(m.storeId)
    const context = { context: m.ctx }
    await owner.insert(inventoryLevel).values({
      storeId: m.storeId,
      variantId: (await owner.select().from(orderLine).where(eq(orderLine.id, lineId)))[0]
        ?.variantId as string,
      onHand: 3,
    })
    await call(appRouter.returns.savePolicy, { ...policyInput, warranty: WARRANTY }, context)
    const page = await call(appRouter.aftercare.getClaimOrder, { orderId }, context)
    expect(page).toMatchObject({ startFrom: 'delivered', order: { number: 901 } })
    expect(page?.lines[0]).toMatchObject({ covered: true, claimable: 2 })
    const claim = await call(
      appRouter.aftercare.createClaim,
      { orderId, orderLineId: lineId, problem: 'clicks', wantedPickup: 'customer' },
      context,
    )
    await call(appRouter.returns.approve, { id: claim.id, pickup: { method: 'customer' } }, context)
    await call(
      appRouter.returns.receive,
      { id: claim.id, condition: 'damaged', restock: false },
      context,
    )
    await call(appRouter.aftercare.saveTest, { id: claim.id, result: 'fault' }, context)
    const before = await call(appRouter.aftercare.get, { id: claim.id }, context)
    expect(before?.warranty).toMatchObject({
      canReplace: true,
      cover: { covered: true, termFrom: 'usual', term: { length: 24, unit: 'months' } },
    })
    expect(before?.exchange).toBeNull()
    const made = await call(appRouter.aftercare.sendNewItem, { id: claim.id }, context)
    const again = await call(appRouter.aftercare.sendNewItem, { id: claim.id }, context)
    expect(again).toMatchObject({ orderId: made.orderId, created: false })
    const card = await call(appRouter.returns.forOrder, { orderId }, context)
    expect(card?.returns[0]?.newOrder).toMatchObject({ id: made.orderId, parcel: null })
    const list = await call(appRouter.returns.list, { kind: 'warranty' }, context)
    expect(list.items[0]).toMatchObject({ status: 'resolved', resolution: 'exchange' })
    // Another shop sees none of it.
    const other = await merchant('c@example.com', 'aftercare-c')
    expect(await call(appRouter.aftercare.get, { id: claim.id }, { context: other.ctx })).toBeNull()
    await expect(
      call(appRouter.aftercare.sendNewItem, { id: claim.id }, { context: other.ctx }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })
})
