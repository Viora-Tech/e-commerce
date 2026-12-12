/** SOURCE OF TRUTH: checkout drop-off tests — the stamps are set once and leave updatedAt alone, and the five-step count (opened, contact, shipping, payment started, paid) for a window, test contacts and other stores left out */
import { cart, createDb, order, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { checkoutFunnel, markCheckoutOpened, markShippingQuoted } from './checkout-funnel'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const NOW = new Date('2026-12-12T12:00:00Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000)

let seeded = 0
let orderNo = 0

async function seedStore() {
  seeded++
  const [s] = await owner
    .insert(store)
    .values({ slug: `f${seeded}`, name: 'Waimers' })
    .returning()
  if (!s) throw new Error('seed')
  return s.id
}

type CartSeed = {
  opened: Date | null
  email?: string
  phone?: string
  shipping?: boolean
  /** An order placed from the cart: `cod` (finished) or `online` (gateway not paid yet). */
  placed?: 'cod' | 'online' | 'online_paid'
}

async function seedCart(storeId: string, c: CartSeed) {
  const [row] = await owner
    .insert(cart)
    .values({
      storeId,
      email: c.email ?? null,
      phone: c.phone ?? null,
      checkoutOpenedAt: c.opened,
      shippingQuotedAt: c.shipping ? c.opened : null,
      status: c.placed ? 'converted' : 'open',
    })
    .returning()
  if (!row) throw new Error('seed')
  if (c.placed) {
    orderNo++
    await owner.insert(order).values({
      storeId,
      number: orderNo,
      status: 'open',
      subtotalPaise: 100_000,
      totalPaise: 100_000,
      cartId: row.id,
      paymentMethod: c.placed === 'cod' ? 'cod' : 'razorpay',
      paymentStatus: c.placed === 'online_paid' ? 'paid' : 'unpaid',
      checkoutPaidAt: c.placed === 'online_paid' ? NOW : null,
    })
  }
  return row.id
}

const funnel = (storeId: string, days: number) =>
  withStore(app, storeId, (tx) => checkoutFunnel({ storeId, tx }, { days, now: NOW }))

describe('checkoutFunnel (owner, 12 Dec 2026)', () => {
  it('counts each step among carts whose checkout opened in the window', async () => {
    const storeId = await seedStore()
    await seedCart(storeId, { opened: daysAgo(1) }) // opened only
    await seedCart(storeId, { opened: daysAgo(2), email: 'a@example.com' }) // left at contact
    await seedCart(storeId, { opened: daysAgo(2), phone: '9999999999', shipping: true })
    await seedCart(storeId, {
      opened: daysAgo(3),
      email: 'b@example.com',
      shipping: true,
      placed: 'online',
    }) // gateway not paid
    await seedCart(storeId, { opened: daysAgo(3), email: 'c@example.com', placed: 'cod' })
    await seedCart(storeId, {
      opened: daysAgo(4),
      email: 'd@example.com',
      shipping: true,
      placed: 'online_paid',
    })
    await seedCart(storeId, { opened: daysAgo(20), email: 'old@example.com', shipping: true })
    await seedCart(storeId, { opened: null, email: 'never@example.com' }) // no checkout stamp
    await seedCart(storeId, { opened: daysAgo(1), email: 'x@simulator.amazonses.com' })

    expect(await funnel(storeId, 7)).toEqual({
      opened: 6,
      contact: 5,
      // A placed order counts as past shipping even without the stamp (the COD cart).
      shipping: 4,
      paymentStarted: 3,
      paid: 2,
    })
    expect((await funnel(storeId, 30)).opened).toBe(7)
  })

  it('never counts another store', async () => {
    const mine = await seedStore()
    const other = await seedStore()
    await seedCart(other, { opened: daysAgo(1), email: 'z@example.com' })
    expect((await funnel(mine, 7)).opened).toBe(0)
  })
})

describe('checkout stamps', () => {
  it('are set once and leave updatedAt (the abandoned window) alone', async () => {
    const storeId = await seedStore()
    const id = await seedCart(storeId, { opened: null })
    const [before] = await owner.select().from(cart).where(eq(cart.id, id))
    await withStore(app, storeId, async (tx) => {
      await markCheckoutOpened({ storeId, tx }, id, daysAgo(2))
      await markCheckoutOpened({ storeId, tx }, id, daysAgo(1))
      await markShippingQuoted({ storeId, tx }, id, daysAgo(2))
      await markShippingQuoted({ storeId, tx }, id, daysAgo(1))
    })
    const [after] = await owner.select().from(cart).where(eq(cart.id, id))
    expect(after?.checkoutOpenedAt?.toISOString()).toBe(daysAgo(2).toISOString())
    expect(after?.shippingQuotedAt?.toISOString()).toBe(daysAgo(2).toISOString())
    expect(after?.updatedAt.toISOString()).toBe(before?.updatedAt.toISOString())
  })
})
