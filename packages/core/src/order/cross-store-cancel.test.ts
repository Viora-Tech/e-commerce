/** SOURCE OF TRUTH: cross-store cancel tests
 * Claw Gears #2573 (10 Dec 2026): its payment row was written under Waimers. Cancel with a
 * refund must refuse with a clear message (ORDER_PAYMENT_OTHER_STORE, a 400 in the API), never
 * refund one store's payment from another, and Refund: Later must always cancel. Run on the
 * `app` login (RLS hides the payment) and the owner login (RLS bypassed, the payment visible).
 */
import { createDb, order, payment, refund, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { refundOrderAmount } from './refund-routes'
import { cancelOrderByStaff } from './staff-cancel'
import { OrderPaymentInAnotherStore, orderPaymentElsewhere } from './store-scope'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seed(opts: { mixed: boolean }) {
  const [waimers] = await owner
    .insert(store)
    .values({ slug: 'waimers', name: 'Waimers' })
    .returning()
  const [claw] = await owner.insert(store).values({ slug: 'claw', name: 'Claw Gears' }).returning()
  if (!waimers || !claw) throw new Error('seed')
  const [o] = await owner
    .insert(order)
    .values({
      storeId: claw.id,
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
  if (!o) throw new Error('seed')
  await owner.insert(payment).values({
    storeId: opts.mixed ? waimers.id : claw.id,
    orderId: o.id,
    provider: 'manual',
    providerRef: `manual_${opts.mixed}`,
    amountPaise: 39_900,
    status: 'captured',
  })
  return { claw: claw.id, orderId: o.id }
}

const LOGINS = [
  ['app', app],
  ['owner', owner],
] as const

const cancel = (
  db: typeof app,
  storeId: string,
  orderId: string,
  route: 'none' | 'store_credit' | 'manual' | 'original',
) =>
  withStore(db, storeId, (tx) =>
    cancelOrderByStaff(
      { storeId, tx },
      {
        orderId,
        restock: false,
        notifyCustomer: false,
        refund: route,
        author: 'staff@example.com',
        settingsSecret: 'x'.repeat(32),
      },
      [],
    ),
  )

describe.each(LOGINS)('order whose payment sits in another store (%s login)', (_login, db) => {
  it.each(['store_credit', 'manual', 'original'] as const)(
    'refuses cancel with refund %s, changing nothing',
    async (route) => {
      const { claw, orderId } = await seed({ mixed: true })
      await expect(cancel(db, claw, orderId, route)).rejects.toThrow(
        "This order's payment belongs to another store; choose Refund: Later",
      )
      const [o] = await owner.select().from(order).where(eq(order.id, orderId))
      expect(o?.status).toBe('open')
      expect(await owner.select().from(refund)).toHaveLength(0)
    },
  )

  it('cancels with Refund: Later and touches no payment', async () => {
    const { claw, orderId } = await seed({ mixed: true })
    const o = await cancel(db, claw, orderId, 'none')
    expect(o.status).toBe('cancelled')
    expect(await owner.select().from(refund)).toHaveLength(0)
    const [p] = await owner.select().from(payment).where(eq(payment.orderId, orderId))
    expect(p?.status).toBe('captured')
  })

  it('a refund over the order (edit, payment card) refuses the same way', async () => {
    const { claw, orderId } = await seed({ mixed: true })
    const run = withStore(db, claw, (tx) =>
      refundOrderAmount(
        { storeId: claw, tx },
        { orderId, amountPaise: 100, route: 'manual', reason: 'test', providers: [] },
      ),
    )
    await expect(run).rejects.toBeInstanceOf(OrderPaymentInAnotherStore)
  })
})

describe('order with its own payment', () => {
  it('reports nothing elsewhere and refunds as before', async () => {
    const { claw, orderId } = await seed({ mixed: false })
    expect(
      await withStore(app, claw, (tx) => orderPaymentElsewhere({ storeId: claw, tx }, orderId)),
    ).toBe(false)
    const o = await cancel(app, claw, orderId, 'manual')
    expect(o.status).toBe('cancelled')
    expect(await owner.select().from(refund)).toHaveLength(1)
  })
})
