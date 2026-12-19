/** SOURCE OF TRUTH: checkout drop-off tests — the stamps are set once and leave updatedAt alone, and the five-step count (opened, contact, shipping, payment started, paid) for a window, test contacts and other stores left out */
import { cart, createDb, order, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  addressStepStops,
  checkoutFunnel,
  markAddressField,
  markCheckoutOpened,
  markShippingQuoted,
} from './checkout-funnel'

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

  it('counts a date range, its end left out (the Analytics card)', async () => {
    const storeId = await seedStore()
    await seedCart(storeId, { opened: daysAgo(1), email: 'a@example.com' })
    await seedCart(storeId, { opened: daysAgo(5), email: 'b@example.com', shipping: true })
    await seedCart(storeId, { opened: daysAgo(10), email: 'c@example.com', placed: 'cod' })
    const ranged = await withStore(app, storeId, (tx) =>
      checkoutFunnel({ storeId, tx }, { from: daysAgo(12), to: daysAgo(4) }),
    )
    expect(ranged).toEqual({ opened: 2, contact: 2, shipping: 2, paymentStarted: 1, paid: 1 })
    const edge = await withStore(app, storeId, (tx) =>
      checkoutFunnel({ storeId, tx }, { from: daysAgo(5), to: daysAgo(1) }),
    )
    expect(edge.opened).toBe(1)
  })

  it('never counts another store', async () => {
    const mine = await seedStore()
    const other = await seedStore()
    await seedCart(other, { opened: daysAgo(1), email: 'z@example.com' })
    expect((await funnel(mine, 7)).opened).toBe(0)
  })
})

describe('address step stops (owner, 18 Dec 2026)', () => {
  it('keeps the last field left and counts it for shoppers who did not order', async () => {
    const storeId = await seedStore()
    const a = await seedCart(storeId, { opened: daysAgo(1), email: 'a@example.com' })
    const b = await seedCart(storeId, { opened: daysAgo(2), email: 'b@example.com' })
    const c = await seedCart(storeId, { opened: daysAgo(2), email: 'c@example.com' })
    const done = await seedCart(storeId, {
      opened: daysAgo(1),
      email: 'd@example.com',
      placed: 'cod',
    })
    await seedCart(storeId, { opened: daysAgo(1), email: 'e@example.com' }) // never typed an address
    await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      await markAddressField(ctx, a, 'pincode', false)
      await markAddressField(ctx, a, 'line1', true)
      await markAddressField(ctx, a, 'line2', false) // the PIN fill stays recorded
      await markAddressField(ctx, b, 'line2', false)
      await markAddressField(ctx, c, 'pincode', false)
      await markAddressField(ctx, done, 'city', true) // converted: not written
    })
    const [rowA] = await owner.select().from(cart).where(eq(cart.id, a))
    expect(rowA).toMatchObject({ checkoutAddressField: 'line2', checkoutPinFilled: true })
    const stops = await withStore(app, storeId, (tx) =>
      addressStepStops({ storeId, tx }, { days: 7, now: NOW }),
    )
    expect(stops).toEqual({
      total: 3,
      pinFilled: 1,
      fields: [
        { field: 'line2', count: 2 },
        { field: 'pincode', count: 1 },
      ],
    })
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
