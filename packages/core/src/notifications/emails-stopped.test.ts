/** SOURCE OF TRUTH: "customer emails stopped" watch tests — the rule (two orders, no message, not told in 12 hours), the platform email and its dedupe rows, the bell line, and the store lookup the worker starts from */
import {
  createDb,
  notification,
  order,
  store,
  storesWithRecentOrders,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { MarketingSend, NotificationChannel } from '@commerce/notifications'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { PlatformCodeSender } from '../accounts/deliver-code'
import {
  checkEmailsStopped,
  EMAILS_STOPPED_TEMPLATE,
  emailsStopped,
  emailsStoppedAlertShowing,
} from './emails-stopped'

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
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60 * 1000)

let seeded = 0

async function seedStore(orders: Date[]) {
  seeded++
  const [s] = await owner
    .insert(store)
    .values({ slug: `e${seeded}`, name: 'Claw', contactEmail: 'owner@claw.example' })
    .returning()
  if (!s) throw new Error('seed')
  const ids: string[] = []
  for (const [i, placedAt] of orders.entries()) {
    const [o] = await owner
      .insert(order)
      .values({
        storeId: s.id,
        number: i + 1,
        status: 'open',
        subtotalPaise: 100_000,
        totalPaise: 100_000,
        email: `shopper${i}@example.com`,
        placedAt,
      })
      .returning()
    ids.push(o?.id as string)
  }
  return { storeId: s.id, orderIds: ids }
}

/** The platform account, recording what it sends. */
function platform() {
  const sent: MarketingSend[] = []
  const channel = {
    id: 'platform_email',
    sendMarketing: async (m: MarketingSend) => {
      sent.push(m)
      return { ok: true as const, providerRef: `m${sent.length}` }
    },
  } as unknown as NotificationChannel
  const sender: PlatformCodeSender = {
    transport: {
      fromEmail: 'no-reply@platform.example',
      fromName: 'Koomerce',
      channel: () => channel,
    },
  }
  return { sender, sent }
}

const alertRows = (storeId: string) =>
  owner
    .select()
    .from(notification)
    .where(eq(notification.storeId, storeId))
    .then((rows) => rows.filter((r) => r.template === EMAILS_STOPPED_TEMPLATE))

describe('emailsStopped (the rule)', () => {
  it('needs two orders, no message attempted and no alert in 12 hours', () => {
    expect(emailsStopped({ orders: 2, attempts: 0, alertedRecently: false })).toBe(true)
    expect(emailsStopped({ orders: 1, attempts: 0, alertedRecently: false })).toBe(false)
    expect(emailsStopped({ orders: 5, attempts: 1, alertedRecently: false })).toBe(false)
    expect(emailsStopped({ orders: 5, attempts: 0, alertedRecently: true })).toBe(false)
  })
})

describe('checkEmailsStopped (owner, 12 Dec 2026)', () => {
  it('two orders and no message: emails the owner once, lights the bell, then waits 12 hours', async () => {
    const { storeId } = await seedStore([hoursAgo(1), hoursAgo(3)])
    const p = platform()
    const deps = { adminUrl: 'https://admin.example', platform: p.sender, now: NOW }

    const first = await checkEmailsStopped(app, storeId, deps)
    expect(first).toMatchObject({ alerted: true, emailed: 1, facts: { orders: 2, attempts: 0 } })
    expect(p.sent).toHaveLength(1)
    expect(p.sent[0]).toMatchObject({ kind: 'email', to: { email: 'owner@claw.example' } })
    expect((await alertRows(storeId)).map((r) => r.status)).toEqual(['sent'])
    expect(await withStore(app, storeId, (tx) => emailsStoppedAlertShowing(tx, NOW))).toBe(true)

    // An hour later: still silent, but already told.
    const later = new Date(NOW.getTime() + 60 * 60 * 1000)
    expect((await checkEmailsStopped(app, storeId, { ...deps, now: later })).alerted).toBe(false)
    expect(p.sent).toHaveLength(1)

    // 13 hours later the bell line is gone and a fresh alert may go.
    const next = new Date(NOW.getTime() + 13 * 60 * 60 * 1000)
    expect(await withStore(app, storeId, (tx) => emailsStoppedAlertShowing(tx, next))).toBe(false)
  })

  it('stays quiet when any customer message was attempted (even a failed one)', async () => {
    const { storeId, orderIds } = await seedStore([hoursAgo(1), hoursAgo(2)])
    await owner.insert(notification).values({
      storeId,
      orderId: orderIds[0],
      channel: 'platform_email',
      template: 'order_placed',
      to: 'shopper0@example.com',
      status: 'failed',
      createdAt: hoursAgo(1),
    })
    const p = platform()
    const r = await checkEmailsStopped(app, storeId, {
      adminUrl: 'https://admin.example',
      platform: p.sender,
      now: NOW,
    })
    expect(r.alerted).toBe(false)
    expect(p.sent).toHaveLength(0)
  })

  it('stays quiet for one order, or orders older than 6 hours, or test orders', async () => {
    const p = platform()
    const deps = { adminUrl: 'https://admin.example', platform: p.sender, now: NOW }
    const one = await seedStore([hoursAgo(1)])
    expect((await checkEmailsStopped(app, one.storeId, deps)).alerted).toBe(false)
    const old = await seedStore([hoursAgo(7), hoursAgo(8)])
    expect((await checkEmailsStopped(app, old.storeId, deps)).alerted).toBe(false)
    const test = await seedStore([hoursAgo(1), hoursAgo(2)])
    await owner.update(order).set({ isTest: true }).where(eq(order.storeId, test.storeId))
    expect((await checkEmailsStopped(app, test.storeId, deps)).alerted).toBe(false)
    expect(p.sent).toHaveLength(0)
  })

  it('records a skipped alert when the platform account is not configured', async () => {
    const { storeId } = await seedStore([hoursAgo(1), hoursAgo(2)])
    const r = await checkEmailsStopped(app, storeId, {
      adminUrl: 'https://admin.example',
      platform: { transport: null },
      now: NOW,
    })
    expect(r).toMatchObject({ alerted: true, emailed: 0 })
    expect((await alertRows(storeId)).map((x) => x.status)).toEqual(['skipped'])
  })
})

describe('storesWithRecentOrders (where the worker starts)', () => {
  it('lists only stores with enough real orders since the time given', async () => {
    const busy = await seedStore([hoursAgo(1), hoursAgo(2)])
    const quiet = await seedStore([hoursAgo(1)])
    const ids = await storesWithRecentOrders(app, hoursAgo(6), 2)
    expect(ids).toContain(busy.storeId)
    expect(ids).not.toContain(quiet.storeId)
  })
})
