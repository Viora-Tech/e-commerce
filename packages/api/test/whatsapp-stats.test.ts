import { cart, createDb, notification, order, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { whatsappStats } from '../src/services/whatsapp-stats.service'

/** Apps → WhatsApp → Home's figures, from the notification log and the cart reminders' orders. */
const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const now = new Date('2026-12-12T12:00:00Z')
const daysAgo = (n: number) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000)

describe('whatsappStats', () => {
  it('counts sent, delivered, read and failed, and revenue from reminded carts', async () => {
    const [s] = await owner.insert(store).values({ slug: 'wa-stats', name: 'S' }).returning()
    const storeId = s?.id as string
    const [c] = await owner.insert(cart).values({ storeId }).returning()
    const base = { storeId, channel: 'whatsapp', to: '919810012345', createdAt: daysAgo(2) }
    await owner.insert(notification).values([
      { ...base, template: 'order_placed', status: 'sent', deliveryStatus: 'read' },
      { ...base, template: 'order_shipped', status: 'sent', deliveryStatus: 'delivered' },
      { ...base, template: 'delivered', status: 'failed' },
      { ...base, cartId: c?.id, template: 'checkout_recovery', status: 'sent' },
      // The period before, and another channel: neither counts now.
      { ...base, template: 'order_placed', status: 'sent', createdAt: daysAgo(40), cartId: null },
      { ...base, channel: 'email', template: 'order_placed', status: 'sent' },
    ])
    await owner.insert(order).values({
      storeId,
      number: 1001,
      status: 'open',
      subtotalPaise: 50_000,
      totalPaise: 50_000,
      cartId: c?.id,
    })
    const r = await withStore(app, storeId, (tx) => whatsappStats(tx, { days: 30 }, now))
    expect(r.current).toEqual({
      sent: 3,
      delivered: 2,
      read: 1,
      failed: 1,
      replies: 0,
      recoveredPaise: 50_000,
      recoveredOrders: 1,
    })
    expect(r.previous.sent).toBe(1)
  })
})
