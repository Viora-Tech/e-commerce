/**
 * A payment through a gateway's staff-only sandbox (Velocity on its test keys, 23 Dec 2026) makes
 * a TEST order: `is_test` set, so `notTestOrder` (analytics, reports, customer stats, invoices)
 * leaves it out. The same gateway on live keys makes a real order. No gateway is called.
 */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  order,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { FakePaymentProvider } from '../providers/payment'
import { placeOrderAndPay } from './place-order'
import { notTestOrder } from './test-orders'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** A lender shaped like Velocity: staff only on its test keys. */
class SandboxLender extends FakePaymentProvider {
  readonly testStaffOnly = true
  constructor(readonly mode: 'test' | 'live') {
    super({ mode: 'capture', id: 'velocity' })
  }
}

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'waimers', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Black', pricePaise: 499900 })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 5 })
  const [c] = await owner.insert(cart).values({ storeId: s.id }).returning()
  if (!c) throw new Error('seed')
  await owner
    .insert(cartLine)
    .values({ storeId: s.id, cartId: c.id, variantId: v.id, quantity: 1, unitPricePaise: 499900 })
  return { storeId: s.id, cartId: c.id }
}

describe('sandbox payments make test orders', () => {
  it('marks the order test and keeps it out of sales', async () => {
    const { storeId, cartId } = await seed()
    const r = await placeOrderAndPay(app, storeId, {
      cartId,
      paymentProvider: new SandboxLender('test'),
    })
    const [o] = await owner.select().from(order).where(eq(order.id, r.orderId))
    expect(o?.isTest).toBe(true)
    expect(o?.paymentMethod).toBe('velocity')
    const counted = await withStore(app, storeId, (tx) =>
      tx.select({ id: order.id }).from(order).where(notTestOrder),
    )
    expect(counted).toEqual([])
  })

  it('live keys make a real order, as before', async () => {
    const { storeId, cartId } = await seed()
    const r = await placeOrderAndPay(app, storeId, {
      cartId,
      paymentProvider: new SandboxLender('live'),
    })
    const [o] = await owner.select().from(order).where(eq(order.id, r.orderId))
    expect(o?.isTest).toBe(false)
  })
})
