/** SOURCE OF TRUTH: another way to pay after Snapmint — WHAT: one order, one open payment, never paid twice; HOW: real orders against the test database, two stub gateways. */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  order,
  payment,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { placeOrderAndPay } from '../order/place-order'
import { applyPaymentStatus } from './confirm'
import { GatewayDouble } from './gateway-double.test-util'
import { canPayAnotherWay, payAnotherWay } from './pay-another-way'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

/** The stub gateway as Snapmint, its references kept apart from the other gateway's. */
class LenderDouble extends GatewayDouble {
  override readonly id = 'snapmint' as 'gw'
  override async createPayment(input: Parameters<GatewayDouble['createPayment']>[0]) {
    const r = await super.createPayment(input)
    return { ...r, providerRef: `sm_${r.providerRef}` }
  }
}

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** A ₹100 checkout with Snapmint, left there unpaid. */
async function snapmintOrder() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'w' }).returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Black', pricePaise: 10000 })
    .returning()
  const variantId = v?.id as string
  await owner.insert(inventoryLevel).values({ storeId, variantId, onHand: 5 })
  const [c] = await owner.insert(cart).values({ storeId }).returning()
  const cartId = c?.id as string
  await owner
    .insert(cartLine)
    .values({ storeId, cartId, variantId, quantity: 1, unitPricePaise: 10000 })
  const lender = new LenderDouble()
  const { orderId } = await placeOrderAndPay(app, storeId, { cartId, paymentProvider: lender })
  return { storeId, orderId, lender, gateway: new GatewayDouble() }
}
type Seeded = Awaited<ReturnType<typeof snapmintOrder>>

const choose = (t: Seeded) => payAnotherWay(app, t.storeId, t.orderId, t.lender, t.gateway)
const payments = (t: Seeded) => owner.select().from(payment).where(eq(payment.orderId, t.orderId))
const byProvider = async (t: Seeded, provider: string) =>
  (await payments(t)).filter((p) => p.provider === provider)
const orderOf = async (t: Seeded) =>
  (await owner.select().from(order).where(eq(order.id, t.orderId)))[0]
const setLender = (t: Seeded, set: Partial<typeof payment.$inferInsert>) =>
  owner
    .update(payment)
    .set(set)
    .where(and(eq(payment.orderId, t.orderId), eq(payment.provider, 'snapmint')))
const capture = async (t: Seeded, provider: string) => {
  const [p] = await byProvider(t, provider)
  return withStore(app, t.storeId, (tx) =>
    applyPaymentStatus(
      { storeId: t.storeId, tx },
      { paymentId: p?.id as string, status: 'captured', providerPaymentId: `paid_${provider}` },
    ),
  )
}

describe('payAnotherWay', () => {
  it.each(['pending', 'failed'] as const)('moves a %s Snapmint order to the gateway', async (s) => {
    const t = await snapmintOrder()
    await setLender(t, { status: s })
    const started = await choose(t)
    expect(started.session).toMatchObject({ kind: 'client', provider: 'gw' })
    expect((await byProvider(t, 'gw')).map((p) => [p.status, p.amountPaise])).toEqual([
      ['pending', 10000],
    ])
    expect((await byProvider(t, 'snapmint'))[0]?.status).toBe(
      s === 'pending' ? 'cancelled' : 'failed',
    )
    expect((await orderOf(t))?.paymentMethod).toBe('gw')
  })

  it('opens one gateway payment for two taps', async () => {
    const t = await snapmintOrder()
    await choose(t)
    await choose(t)
    expect(await byProvider(t, 'gw')).toHaveLength(1)
    expect(t.gateway.created).toHaveLength(1)
  })

  it('records the order as paid when Snapmint did take the money', async () => {
    const t = await snapmintOrder()
    await setLender(t, { status: 'failed' })
    const [p] = await byProvider(t, 'snapmint')
    t.lender.status.set(p?.providerRef as string, 'captured')
    const started = await choose(t)
    expect(started.becameCaptured).toBe(true)
    expect(await byProvider(t, 'gw')).toEqual([])
    expect((await orderOf(t))?.checkoutPaidAt).not.toBeNull()
  })

  it('opens nothing while Snapmint cannot be asked', async () => {
    const t = await snapmintOrder()
    t.lender.fetchFails = true
    await expect(choose(t)).rejects.toThrow()
    expect(await byProvider(t, 'gw')).toEqual([])
    expect((await byProvider(t, 'snapmint'))[0]?.status).toBe('pending')
  })

  it('flags Snapmint money that comes after the gateway was paid', async () => {
    const t = await snapmintOrder()
    await choose(t)
    expect((await capture(t, 'gw'))?.refundNeeded).toBe(false)
    expect((await capture(t, 'snapmint'))?.refundNeeded).toBe(true)
  })
})

describe('canPayAnotherWay', () => {
  const o = {
    status: 'open',
    draftSource: null,
    draftExpiredAt: null,
    checkoutPaidAt: null,
    paymentAdjustmentPaise: 0,
  } as Parameters<typeof canPayAnotherWay>[0]
  const at = (status: string, provider = 'snapmint') => ({ provider, status }) as never

  it('is only for an unpaid order Snapmint has not taken', () => {
    expect(canPayAnotherWay(o, at('failed'))).toBe(true)
    expect(canPayAnotherWay(o, at('pending'))).toBe(true)
    expect(canPayAnotherWay(o, at('authorized'))).toBe(false)
    expect(canPayAnotherWay(o, at('captured'))).toBe(false)
    expect(canPayAnotherWay(o, at('failed', 'razorpay'))).toBe(false)
    expect(canPayAnotherWay(o, undefined)).toBe(false)
    expect(canPayAnotherWay({ ...o, checkoutPaidAt: new Date() }, at('failed'))).toBe(false)
    expect(canPayAnotherWay({ ...o, status: 'cancelled' }, at('failed'))).toBe(false)
    expect(canPayAnotherWay({ ...o, paymentAdjustmentPaise: 500 }, at('failed'))).toBe(false)
  })
})
