/** SOURCE OF TRUTH: claim abuse routes — Block from claims (who and when, store-scoped), the claim page's guard facts, and the sidebar's waiting-claims count */
import { createMerchantAuth } from '@commerce/auth'
import {
  address,
  createDb,
  customer,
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

describe('keeping claims fair', () => {
  it('blocks a customer from claims, shows it on the claim, and counts waiting claims', async () => {
    const m = await merchant('fair@example.com', 'aftercare-fair')
    const { orderId, lineId } = await seedOrder(m.storeId)
    const [cu] = await owner
      .insert(customer)
      .values({ storeId: m.storeId, email: 'asha@example.com', name: 'Asha' })
      .returning()
    const customerId = cu?.id as string
    await owner.update(order).set({ customerId }).where(eq(order.id, orderId))
    const context = { context: m.ctx }
    await call(appRouter.returns.savePolicy, { ...policyInput, warranty: WARRANTY }, context)

    const block = await call(
      appRouter.aftercare.blockClaims,
      { customerId, blocked: true },
      context,
    )
    expect(block).toMatchObject({ by: 'fair@example.com' })
    // Staff still open a claim for a blocked customer.
    const [made] = await call(
      appRouter.aftercare.createClaims,
      { orderId, back: 'later', items: [{ orderLineId: lineId, problem: 'not_on' }] },
      context,
    )
    const detail = await call(appRouter.aftercare.get, { id: made?.id as string }, context)
    expect(detail?.guard).toMatchObject({ customerId, block: { by: 'fair@example.com' } })
    const shell = await call(appRouter.store.shell, undefined, context)
    expect(shell.claims).toBe(1)

    expect(
      await call(appRouter.aftercare.blockClaims, { customerId, blocked: false }, context),
    ).toBeNull()
  })

  it("refuses another store's customer", async () => {
    const a = await merchant('one@example.com', 'aftercare-one')
    const b = await merchant('two@example.com', 'aftercare-two')
    const [cu] = await owner
      .insert(customer)
      .values({ storeId: a.storeId, email: 'x@example.com' })
      .returning()
    await expect(
      call(
        appRouter.aftercare.blockClaims,
        { customerId: cu?.id as string, blocked: true },
        { context: b.ctx },
      ),
    ).rejects.toThrow()
    const [row] = await owner
      .select()
      .from(customer)
      .where(eq(customer.id, cu?.id as string))
    expect(row?.claimsBlockedAt).toBeNull()
  })
})
