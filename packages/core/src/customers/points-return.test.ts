/** SOURCE OF TRUTH: loyalty points coming back tests — WHAT: points spent on an order that is cancelled or refunded come back as points (they can buy a reward again) with their own expiry, whatever date staff pick for other credit, the money total stays the same to the paisa, and a customer merge keeps points as points / WHY: points returned as plain store credit left the shopper with ₹ they could spend but no points for rewards */
import { createDb, customer, order, payment, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { addPoints } from '../loyalty/balance'
import { pointsSummary } from '../loyalty/ledger'
import { defaultLoyaltySettings } from '../loyalty/settings'
import { refundPayment } from '../order/refund'
import { cancelOrder } from '../order/status'
import { mergeCustomers } from './merge'
import { changeStoreCredit, storeCreditOf } from './store-credit'
import { spendStoreCreditOnOrder } from './store-credit-checkout'
import { storeCreditReturnDefault } from './store-credit-return'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** Asha with 300 points and ₹500 of store credit that never expires, and an open ₹1,000 order. */
async function seed(expiryMonths = 12) {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const run = <T>(fn: (ctx: StoreContext) => Promise<T>) =>
    withStore(app, s.id, (tx) => fn({ storeId: s.id, tx }))
  const [cu] = await owner
    .insert(customer)
    .values({ storeId: s.id, email: 'asha@example.com', name: 'Asha' })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.id,
      number: 1001,
      status: 'open',
      subtotalPaise: 100_000,
      totalPaise: 100_000,
      email: 'asha@example.com',
      customerId: cu?.id ?? null,
    })
    .returning()
  if (!cu || !o) throw new Error('seed')
  const customerId = cu.id
  await run((ctx) =>
    addPoints(
      ctx,
      { customerId, points: 300, source: 'adjustment', reason: 'Seed' },
      { ...defaultLoyaltySettings, expiryMonths },
    ),
  )
  await run((ctx) =>
    changeStoreCredit(ctx, {
      customerId,
      amountPaise: 50_000,
      kind: 'adjustment',
      reason: 'Goodwill',
    }),
  )
  const held = async (id = customerId) => ({
    points: (await run((ctx) => pointsSummary(ctx, id, 400))).points,
    paise: (await run((ctx) => storeCreditOf(ctx, id))).balancePaise,
  })
  const lastDay = async (id = customerId) =>
    (await run((ctx) => pointsSummary(ctx, id, 400))).expiringSoon?.lastDay ?? null
  const spend = (duePaise: number) =>
    run((ctx) => spendStoreCreditOnOrder(ctx, { orderId: o.id, customerId, duePaise }))
  return { storeId: s.id, run, customerId, orderId: o.id, held, lastDay, spend }
}

describe('points spent on an order that did not happen', () => {
  it('a cancelled unpaid order gives them back as points with the same last day', async () => {
    const t = await seed()
    const day = await t.lastDay()
    await t.spend(100_000)
    expect(await t.held()).toEqual({ points: 0, paise: 0 })
    await t.run((ctx) => cancelOrder(ctx, t.orderId))
    expect(await t.held()).toEqual({ points: 300, paise: 80_000 })
    expect(await t.lastDay()).toBe(day)
  })

  it('the date staff pick is for the other store credit only', async () => {
    const t = await seed()
    const day = await t.lastDay()
    await t.spend(100_000)
    expect(await t.run((ctx) => storeCreditReturnDefault(ctx, t.orderId))).toEqual({
      spentPaise: 50_000,
      pointsPaise: 30_000,
      expiresOn: null,
    })
    await t.run((ctx) => cancelOrder(ctx, t.orderId, { storeCreditExpiresOn: null }))
    expect(await t.held()).toEqual({ points: 300, paise: 80_000 })
    expect(await t.lastDay()).toBe(day)
  })

  it('part refunds add up to the same money, points last, never twice', async () => {
    const t = await seed()
    await t.spend(60_000) // 300 points and ₹300
    const [p] = await owner.select().from(payment).where(eq(payment.orderId, t.orderId))
    const back = (amountPaise: number) =>
      t.run((ctx) => refundPayment(ctx, null, { paymentId: p?.id as string, amountPaise }))
    await back(40_000)
    expect(await t.held()).toEqual({ points: 100, paise: 60_000 })
    await back(20_000)
    expect(await t.held()).toEqual({ points: 300, paise: 80_000 })
  })

  it('a hold given back first is not counted again in the money of a later refund', async () => {
    const t = await seed()
    await t.spend(100_000)
    await t.run((ctx) => cancelOrder(ctx, t.orderId))
    await owner.update(order).set({ status: 'open' }).where(eq(order.id, t.orderId))
    // Staff take store credit for it by hand afterwards: 300 points and ₹100.
    await t.run((ctx) =>
      changeStoreCredit(ctx, {
        customerId: t.customerId,
        amountPaise: -40_000,
        kind: 'payment',
        reason: 'Paid order #1001',
        orderId: t.orderId,
      }),
    )
    const [p] = await owner
      .insert(payment)
      .values({
        storeId: t.storeId,
        orderId: t.orderId,
        provider: 'store_credit',
        providerRef: 'by_hand',
        status: 'captured',
        amountPaise: 40_000,
      })
      .returning()
    await t.run((ctx) =>
      refundPayment(ctx, null, { paymentId: p?.id as string, amountPaise: 40_000 }),
    )
    expect((await t.held()).paise).toBe(80_000)
  })
})

describe('merging customers', () => {
  it.each([
    ['points that expire', 12],
    ['points that never expire', 0],
  ])('keeps %s as points', async (_name, months) => {
    const t = await seed(months)
    const day = await t.lastDay()
    const [kept] = await owner
      .insert(customer)
      .values({ storeId: t.storeId, email: 'kept@example.com', name: 'Kept' })
      .returning()
    const keepId = kept?.id as string
    await t.run((ctx) =>
      mergeCustomers(ctx, {
        keepId,
        mergeId: t.customerId,
        actor: { type: 'staff', id: 'u1', label: 'Owner' },
      }),
    )
    expect(await t.held(keepId)).toEqual({ points: 300, paise: 80_000 })
    expect(await t.lastDay(keepId)).toBe(day)
  })
})
