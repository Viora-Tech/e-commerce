/** SOURCE OF TRUTH: back to checkout from an unpaid payment — WHAT: the gateway is asked first, the same order is written again with another way to pay, its fee goes, and late money is never kept twice; HOW: real orders against the test database, stub gateways. */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  order,
  orderNote,
  payment,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { cartAwaitsAnotherMethod, PAID_AFTER_RETURN_NOTE } from '../order/checkout-reopen'
import { placeOrderAndPay } from '../order/place-order'
import { CodPaymentProvider } from '../providers/cod'
import { applyPaymentStatus, LATE_RETURNED_NOTE } from './confirm'
import { GatewayDouble } from './gateway-double.test-util'
import { leaveUnpaidPayment } from './return-unpaid'
import { returnedError, returnedWhy, whyFromWords } from './returned-unpaid'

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

/** A ₹100 cart sent to Snapmint, which charges a 5% fee here. */
async function sentToSnapmint(drafts: 'on' | 'off') {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'w',
      name: 'w',
      payments: {
        unpaidAsDrafts: drafts,
        adjustments: { snapmint: { type: 'percent', value: 500, label: 'Snapmint Fee' } },
      },
    })
    .returning()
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
  const t = { storeId, cartId, variantId, lender: new LenderDouble(), gateway: new GatewayDouble() }
  const first = await pay(t, t.lender)
  return { ...t, first }
}
type Base = { storeId: string; cartId: string; lender: GatewayDouble; gateway: GatewayDouble }
type Seeded = Awaited<ReturnType<typeof sentToSnapmint>>

const pay = (t: Base, provider: GatewayDouble | CodPaymentProvider) =>
  placeOrderAndPay(app, t.storeId, {
    cartId: t.cartId,
    paymentProvider: provider,
    checkout: {
      name: 'Rudra',
      email: 'rudra@example.com',
      phone: '9876543210',
      address: { line1: '12 MG Road', city: 'Bengaluru', stateCode: 'KA', pincode: '560001' },
    },
  })
const back = (t: Seeded, storeId = t.storeId) =>
  leaveUnpaidPayment(app, storeId, t.first.orderId, [t.lender, t.gateway])
const theOrder = async () => {
  const rows = await owner.select().from(order)
  expect(rows).toHaveLength(1)
  return rows[0]
}
const pays = async (t: Seeded) =>
  (await owner.select().from(payment).where(eq(payment.orderId, t.first.orderId))).sort(
    (a, b) => a.attempt - b.attempt,
  )
const awaits = (t: Seeded) =>
  withStore(app, t.storeId, (tx) => cartAwaitsAnotherMethod({ storeId: t.storeId, tx }, t.cartId))
const capture = (t: Seeded, paymentId: string) =>
  withStore(app, t.storeId, (tx) =>
    applyPaymentStatus(
      { storeId: t.storeId, tx },
      { paymentId, status: 'captured', providerPaymentId: 'late' },
    ),
  )

for (const drafts of ['on', 'off'] as const) {
  describe(`back from a gateway unpaid, unpaid checkouts as drafts ${drafts}`, () => {
    it('the same order is paid another way, without the first one’s fee', async () => {
      const t = await sentToSnapmint(drafts)
      expect((await theOrder())?.totalPaise).toBe(10500)
      expect(await back(t)).toEqual({ kind: 'reopen', cartId: t.cartId })
      expect(await awaits(t)).toEqual({ provider: 'snapmint', why: 'unfinished' })

      const again = await pay(t, t.gateway)
      expect(again.orderId).toBe(t.first.orderId)
      expect(again.orderNumber).toBe(t.first.orderNumber)
      expect(again.session).toMatchObject({ kind: 'client', provider: 'gw' })
      expect(await theOrder()).toMatchObject({ totalPaise: 10000, paymentMethod: 'gw' })
      expect((await pays(t)).map((p) => [p.provider, p.status, p.amountPaise])).toEqual([
        ['snapmint', 'cancelled', 10500],
        ['gw', 'pending', 10000],
      ])
      const notes = await owner.select().from(orderNote)
      expect(notes.map((n) => n.body)).toContain(PAID_AFTER_RETURN_NOTE('Gateway double'))
      expect(await awaits(t)).toBeNull()
      // One unit held for one order, however often it was checked out.
      const [level] = await owner.select().from(inventoryLevel)
      expect(level?.reserved).toBeLessThanOrEqual(1)
    })

    it('two presses of Pay after coming back open one payment', async () => {
      const t = await sentToSnapmint(drafts)
      await back(t)
      await Promise.all([pay(t, t.gateway), pay(t, t.gateway)])
      await theOrder()
      expect((await pays(t)).filter((p) => p.provider === 'gw')).toHaveLength(1)
      expect(t.gateway.created).toHaveLength(1)
    })

    it('money on the first try after cash was chosen is flagged to refund', async () => {
      const t = await sentToSnapmint(drafts)
      await back(t)
      await pay(t, new CodPaymentProvider())
      const late = await capture(t, (await pays(t))[0]?.id as string)
      expect(late).toMatchObject({ refundNeeded: true, becameCaptured: false })
      const notes = await owner.select().from(orderNote)
      expect(notes.map((n) => n.body)).toContain(LATE_RETURNED_NOTE)
    })

    it('money that arrives before anything else is chosen pays the order', async () => {
      const t = await sentToSnapmint(drafts)
      await back(t)
      const late = await capture(t, (await pays(t))[0]?.id as string)
      expect(late).toMatchObject({ refundNeeded: false, becameCaptured: true })
      expect(await awaits(t)).toBeNull()
      expect((await pay(t, t.gateway)).replayed).toBe(true)
      expect(t.gateway.created).toHaveLength(0)
    })
  })
}

describe('leaveUnpaidPayment', () => {
  it('records the order as paid when the gateway did take the money', async () => {
    const t = await sentToSnapmint('on')
    t.lender.status.set((await pays(t))[0]?.providerRef as string, 'captured')
    expect(await back(t)).toEqual({ kind: 'paid', becameCaptured: true })
    expect(await back(t)).toEqual({ kind: 'paid', becameCaptured: false })
    expect((await theOrder())?.checkoutPaidAt).not.toBeNull()
  })

  it('changes nothing while the gateway cannot be asked', async () => {
    const t = await sentToSnapmint('on')
    t.lender.fetchFails = true
    expect(await back(t)).toEqual({ kind: 'stay' })
    expect((await pays(t))[0]?.status).toBe('pending')
    expect(await awaits(t)).toBeNull()
    expect((await pay(t, t.gateway)).replayed).toBe(true)
  })

  it('asks about every earlier try too', async () => {
    const t = await sentToSnapmint('on')
    await back(t)
    await pay(t, t.gateway)
    t.lender.status.set((await pays(t))[0]?.providerRef as string, 'captured')
    expect((await back(t)).kind).toBe('paid')
  })

  it('keeps the gateway’s words and says they declined it', async () => {
    const t = await sentToSnapmint('on')
    await withStore(app, t.storeId, async (tx) =>
      applyPaymentStatus(
        { storeId: t.storeId, tx },
        {
          paymentId: (await pays(t))[0]?.id as string,
          status: 'failed',
          providerPaymentId: null,
          error: 'Not approved',
        },
      ),
    )
    expect((await back(t)).kind).toBe('reopen')
    expect((await back(t)).kind).toBe('reopen')
    expect((await pays(t))[0]).toMatchObject({
      status: 'failed',
      error: returnedError('declined', 'Not approved'),
    })
    expect(await awaits(t)).toEqual({ provider: 'snapmint', why: 'declined' })
  })

  it('never touches another store’s order, or one paid in cash', async () => {
    const t = await sentToSnapmint('on')
    const [other] = await owner.insert(store).values({ slug: 'x', name: 'x' }).returning()
    expect(await back(t, other?.id as string)).toEqual({ kind: 'stay' })
    expect((await pays(t))[0]?.status).toBe('pending')
    await back(t)
    await pay(t, new CodPaymentProvider())
    expect((await back(t)).kind).not.toBe('reopen')
  })
})

describe('why a payment was left', () => {
  it('reads the mark back, and nothing else', () => {
    expect(returnedWhy(returnedError('timeout', 'x'))).toBe('timeout')
    expect(returnedWhy('declined')).toBeNull()
    expect(returnedWhy(null)).toBeNull()
  })
  it('sorts the gateway’s words', () => {
    expect(whyFromWords('Payment was not completed on time, session expired')).toBe('timeout')
    expect(whyFromWords('Request timed out')).toBe('timeout')
    expect(whyFromWords('Payment processing cancelled by user')).toBe('unfinished')
    expect(whyFromWords('Your payment was declined by the bank')).toBe('declined')
  })
})
