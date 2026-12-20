/** SOURCE OF TRUTH: reward codes on cancelled orders tests — WHAT: after the order that used a reward code is cancelled, the shopper can use the code again or staff can return the points, never both; a code on a live order or an open checkout stays taken / WHY: the code worked again but staff could not return the points, and returning them while the code still worked would give the reward twice */
import { discount, discountUsage, loyaltyRedemption, order } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { recordDiscountUse, recordDiscountUses } from '../discounts/usage'
import { DiscountUnavailable } from '../errors'
import { cancelOrder } from '../order/status'
import { addPoints } from './balance'
import { runLoyaltySweepSteps } from './daily'
import { app, at, owner, run, type Seed, seed, settingsWith, T0 } from './fixtures.test-util'
import { pointsSummary } from './ledger'
import { loyaltyMoneyBack } from './order-events'
import { cancelRedemption, redeemReward } from './redeem'
import { markRedemptionsUsed } from './redemption-use'
import { saveReward } from './rewards'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const S = settingsWith()

/** Asha holds a code that cost all of her 200 points. */
async function withCode() {
  const t = await seed()
  const red = await run(t.storeId, async (ctx) => {
    await addPoints(
      ctx,
      { customerId: t.customerId, points: 200, source: 'adjustment', reason: 'test' },
      S,
      T0,
    )
    const r = await saveReward(
      ctx,
      null,
      { title: 'Reward', type: 'amount_off', pointsCost: 200, value: 10_000, codeDays: 30 },
      T0,
    )
    return redeemReward(ctx, { customerId: t.customerId, rewardId: r.id }, S, T0)
  })
  return { t, id: red.id, discountId: red.discountId as string }
}

let number = 1
async function newOrder(t: Seed, status: 'open' | 'draft' = 'open') {
  const [o] = await owner
    .insert(order)
    .values({
      storeId: t.storeId,
      number: number++,
      status,
      subtotalPaise: 100_000,
      totalPaise: 90_000,
      customerId: t.customerId,
      email: 'asha@example.com',
    })
    .returning()
  if (!o) throw new Error('seed')
  return o.id
}

const spendCode = (t: Seed, discountId: string, orderId: string) =>
  run(t.storeId, (ctx) =>
    recordDiscountUse(ctx, discountId, {
      id: orderId,
      customerId: t.customerId,
      email: 'asha@example.com',
      discountPaise: 10_000,
    }),
  )
const noteCode = (t: Seed, discountId: string, orderId: string) =>
  run(t.storeId, (ctx) =>
    recordDiscountUses(
      ctx,
      { discount: { id: discountId } } as never,
      { id: orderId, customerId: t.customerId, email: null, discountPaise: 10_000 },
      { noteOnly: true },
    ),
  )
const status = async (id: string) =>
  (await owner.select().from(loyaltyRedemption).where(eq(loyaltyRedemption.id, id)))[0]
const giveBack = (t: Seed, id: string) =>
  run(t.storeId, (ctx) => cancelRedemption(ctx, id, 'staff@w.in', S, at(1)))
const points = (t: Seed) =>
  run(t.storeId, async (ctx) => (await pointsSummary(ctx, t.customerId, 0, at(1))).points)

/** The order used the code, was paid, then cancelled. */
async function usedThenCancelled() {
  const s = await withCode()
  const orderId = await newOrder(s.t)
  await spendCode(s.t, s.discountId, orderId)
  await run(s.t.storeId, (ctx) => markRedemptionsUsed(ctx, orderId))
  expect((await status(s.id))?.status).toBe('used')
  await run(s.t.storeId, (ctx) => cancelOrder(ctx, orderId))
  return { ...s, orderId }
}

describe('a reward code whose order was cancelled', () => {
  it('opens again, and staff can return the points; then the code is dead', async () => {
    const { t, id, discountId, orderId } = await usedThenCancelled()
    await run(t.storeId, (ctx) => loyaltyMoneyBack(ctx, orderId, S, {}, at(1)))
    expect(await status(id)).toMatchObject({ status: 'issued', orderId: null })
    expect((await giveBack(t, id)).status).toBe('cancelled')
    expect(await points(t)).toBe(200)
    await expect(spendCode(t, discountId, await newOrder(t))).rejects.toThrow(DiscountUnavailable)
    await expect(noteCode(t, discountId, await newOrder(t, 'draft'))).rejects.toThrow(
      DiscountUnavailable,
    )
  })

  it('used again by the shopper: the points cannot come back', async () => {
    const { t, id, discountId, orderId } = await usedThenCancelled()
    await run(t.storeId, (ctx) => loyaltyMoneyBack(ctx, orderId, S, {}, at(1)))
    await spendCode(t, discountId, await newOrder(t))
    await expect(giveBack(t, id)).rejects.toMatchObject({ reason: 'used' })
    expect(await points(t)).toBe(0)
  })

  it('an open checkout holding the code blocks the return', async () => {
    const { t, id, discountId, orderId } = await usedThenCancelled()
    await run(t.storeId, (ctx) => loyaltyMoneyBack(ctx, orderId, S, {}, at(1)))
    await noteCode(t, discountId, await newOrder(t, 'draft'))
    await expect(giveBack(t, id)).rejects.toMatchObject({ reason: 'used' })
  })

  it('the sweep opens codes of orders cancelled before', async () => {
    const { t, id } = await usedThenCancelled()
    await run(t.storeId, (ctx) => runLoyaltySweepSteps(ctx, S, at(1)))
    expect((await status(id))?.status).toBe('issued')
  })

  it('a late "paid" for the cancelled order does not close it again', async () => {
    const { t, id, orderId } = await usedThenCancelled()
    await run(t.storeId, (ctx) => loyaltyMoneyBack(ctx, orderId, S, {}, at(1)))
    expect(await run(t.storeId, (ctx) => markRedemptionsUsed(ctx, orderId))).toBe(0)
    expect((await status(id))?.status).toBe('issued')
  })

  it('a refund without a cancel keeps the code spent', async () => {
    const { t, id, discountId } = await withCode()
    const orderId = await newOrder(t)
    await spendCode(t, discountId, orderId)
    await run(t.storeId, (ctx) => markRedemptionsUsed(ctx, orderId))
    await run(t.storeId, (ctx) => loyaltyMoneyBack(ctx, orderId, S, {}, at(1)))
    expect((await status(id))?.status).toBe('used')
  })

  it('returning the points and using the code at the same moment: only one wins', async () => {
    const { t, id, discountId, orderId } = await usedThenCancelled()
    await run(t.storeId, (ctx) => loyaltyMoneyBack(ctx, orderId, S, {}, at(1)))
    const next = await newOrder(t)
    await Promise.allSettled([giveBack(t, id), spendCode(t, discountId, next)])
    const used = await owner.select().from(discountUsage).where(eq(discountUsage.orderId, next))
    const [d] = await owner.select().from(discount).where(eq(discount.id, discountId))
    const returned = (await points(t)) === 200
    expect(returned).toBe(used.length === 0)
    expect(d?.status === 'disabled').toBe(returned)
  })
})
