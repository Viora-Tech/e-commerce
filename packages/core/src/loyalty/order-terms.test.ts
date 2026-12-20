/** SOURCE OF TRUTH: loyalty order points keep their rule tests — WHAT: changing the rate or turning order points off later changes neither waiting nor credited points, a refund takes back its share at the first rate, entries made before the rule was saved work their rate out from the saved points, a duplicate capture sent back costs nothing, and an order delivered before it is paid earns once paid / WHY: the rate at the time is what the shopper was promised */
import { loyaltyEntry, order, payment, refund, store } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { AppHookContext } from '@commerce/plugins'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { loyaltyPlugin } from './app'
import { creditDueEntry, duePointEntryIds, planOrderPoints, reverseOrderPoints } from './earn'
import {
  app,
  at,
  deliveredOrder,
  owner,
  run,
  type Seed,
  seed,
  settingsWith,
  T0,
} from './fixtures.test-util'
import { pointsSummary } from './ledger'
import type { LoyaltySettings } from './settings'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const ONE = settingsWith({ pointsPer100: 1 })
const FIVE = settingsWith({ pointsPer100: 5 })
const OFF = settingsWith({ pointsPer100: 0 })

const points = (t: Seed, now: Date) =>
  run(t.storeId, async (ctx) => (await pointsSummary(ctx, t.customerId, 0, now)).points)
const plan = (t: Seed, orderId: string, s: LoyaltySettings = ONE) =>
  run(t.storeId, (ctx) => planOrderPoints(ctx, orderId, s, T0))
async function credit(t: Seed, s: LoyaltySettings, now: Date) {
  const ids = await run(t.storeId, (ctx) => duePointEntryIds(ctx, now))
  for (const id of ids) await run(t.storeId, (ctx) => creditDueEntry(ctx, id, s, now))
}
async function refundRow(t: Seed, o: { orderId: string; paymentId: string }, paise: number) {
  const [r] = await owner
    .insert(refund)
    .values({
      storeId: t.storeId,
      orderId: o.orderId,
      paymentId: o.paymentId,
      amountPaise: paise,
      status: 'manual',
      createdAt: at(9),
    })
    .returning()
  if (!r) throw new Error('seed')
  return r.id
}
const reverse = (
  t: Seed,
  orderId: string,
  s: LoyaltySettings,
  now: Date,
  opts: { refundId?: string } = {},
) => run(t.storeId, (ctx) => reverseOrderPoints(ctx, orderId, s, now, opts))
/** As an entry written before the rule was saved on it (migration 0314). */
const forgetTerms = (orderId: string) =>
  owner.update(loyaltyEntry).set({ earnTerms: null }).where(eq(loyaltyEntry.orderId, orderId))

describe('the earning rule is fixed when the order earns', () => {
  it.each([
    ['a higher rate', FIVE],
    ['order points off', OFF],
  ])('waiting points are credited as promised after %s', async (_name, later) => {
    const t = await seed()
    const o = await deliveredOrder(t, 250_000)
    await plan(t, o.orderId)
    await credit(t, later, at(8))
    expect(await points(t, at(8))).toBe(25)
  })

  it.each([
    ['a higher rate', FIVE],
    ['order points off', OFF],
  ])('a half refund takes back half after %s', async (_name, later) => {
    const t = await seed()
    const o = await deliveredOrder(t, 200_000)
    await plan(t, o.orderId)
    await credit(t, ONE, at(8))
    await refundRow(t, o, 100_000)
    expect(await reverse(t, o.orderId, later, at(9))).toBe(10)
    expect(await points(t, at(9))).toBe(10)
  })

  it('counts shipping as it did when the order earned', async () => {
    const t = await seed()
    const o = await deliveredOrder(t, 195_100) // 2,000 with shipping
    await plan(t, o.orderId, settingsWith({ includeShipping: true }))
    await credit(t, ONE, at(8))
    expect(await points(t, at(8))).toBe(20)
  })

  it('an order delivered while order points are off earns nothing', async () => {
    const t = await seed()
    const o = await deliveredOrder(t, 200_000)
    expect(await plan(t, o.orderId, OFF)).toBeNull()
  })
})

describe('entries made before the rule was saved', () => {
  it('waiting points keep the rate they were worked out with', async () => {
    const t = await seed()
    const o = await deliveredOrder(t, 250_000)
    await plan(t, o.orderId)
    await forgetTerms(o.orderId)
    await credit(t, FIVE, at(8))
    expect(await points(t, at(8))).toBe(25)
  })

  it('waiting points lose only the refund’s share, also when the new rate hides it', async () => {
    const t = await seed()
    const o = await deliveredOrder(t, 200_000)
    await plan(t, o.orderId)
    await forgetTerms(o.orderId)
    const refundId = await refundRow(t, o, 100_000)
    // At 2 points per ₹100 the half left would also give 20.
    await reverse(t, o.orderId, settingsWith({ pointsPer100: 2 }), at(1), { refundId })
    await credit(t, FIVE, at(8))
    expect(await points(t, at(8))).toBe(10)
  })

  it.each([
    ['a higher rate', FIVE],
    ['order points off', OFF],
  ])('credited points: a half refund takes half after %s', async (_name, later) => {
    const t = await seed()
    const o = await deliveredOrder(t, 200_000)
    await plan(t, o.orderId)
    await credit(t, ONE, at(8))
    await forgetTerms(o.orderId)
    await refundRow(t, o, 100_000)
    expect(await reverse(t, o.orderId, later, at(9))).toBe(10)
    const [e] = await owner
      .select()
      .from(loyaltyEntry)
      .where(and(eq(loyaltyEntry.orderId, o.orderId), eq(loyaltyEntry.source, 'order')))
    expect(e?.earnTerms).toMatchObject({ pointsPer100: 1 })
  })
})

it('sending back a second capture of the same order costs no points', async () => {
  const t = await seed()
  const o = await deliveredOrder(t, 200_000)
  await plan(t, o.orderId)
  await credit(t, ONE, at(8))
  const [twice] = await owner
    .insert(payment)
    .values({
      storeId: t.storeId,
      orderId: o.orderId,
      provider: 'razorpay',
      providerRef: 'twice',
      status: 'captured',
      refundNeeded: true,
      amountPaise: 204_900,
    })
    .returning()
  if (!twice) throw new Error('seed')
  await refundRow(t, { orderId: o.orderId, paymentId: twice.id }, 204_900)
  expect(await reverse(t, o.orderId, ONE, at(9))).toBe(0)
  expect(await points(t, at(9))).toBe(20)
})

describe('delivered before it is paid', () => {
  const hook = async (
    t: Seed,
    event: 'order.paid' | 'order.delivered',
    orderId: string,
  ): Promise<void> => {
    const ctx = {
      storeId: t.storeId,
      inStore: (fn: Parameters<AppHookContext['inStore']>[0]) => run(t.storeId, (c) => fn(c.tx)),
    } as unknown as AppHookContext
    await loyaltyPlugin.hooks?.[event]?.(ctx, { storeId: t.storeId, orderId })
  }
  const entries = (orderId: string) =>
    owner.select().from(loyaltyEntry).where(eq(loyaltyEntry.orderId, orderId))

  it('earns once paid, held from the delivery, once', async () => {
    const t = await seed()
    await owner
      .update(store)
      .set({ returns: { enabled: true, windowDays: 7 } as never })
      .where(eq(store.id, t.storeId))
    const o = await deliveredOrder(t, 250_000, {
      paymentMethod: 'razorpay',
      paymentStatus: 'unpaid',
      deliveredAt: T0,
    })
    await hook(t, 'order.delivered', o.orderId)
    expect(await entries(o.orderId)).toHaveLength(0)
    await owner.update(order).set({ paymentStatus: 'paid' }).where(eq(order.id, o.orderId))
    await hook(t, 'order.paid', o.orderId)
    await hook(t, 'order.paid', o.orderId)
    const rows = await entries(o.orderId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'pending', points: 25, availableAt: at(7) })
  })

  it('a paid order not delivered yet still waits for delivery', async () => {
    const t = await seed()
    const o = await deliveredOrder(t, 250_000, { fulfillmentStatus: 'fulfilled' })
    await hook(t, 'order.paid', o.orderId)
    expect(await entries(o.orderId)).toHaveLength(0)
  })
})
