/** SOURCE OF TRUTH: loyalty referral tests — WHAT: a friend with a code gets their welcome code at once, the referrer is rewarded only after the friend's delivered order passes the return window, and the fraud checks (self, same inbox, phone, address, device, existing customer, limit, one referral per friend, unpaid or cancelled orders) give nothing / WHY: referral rewards are money handed to strangers; each refusal must happen before anything is given */
import { customer, discount, loyaltyEntry, loyaltyReferral, order, refund } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { takePoints } from './balance'
import {
  addCustomer,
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
import { ensureMember } from './member'
import {
  attachReferral,
  completeDueReferrals,
  referralOrderDelivered,
  undoOrderReferral,
} from './referrals'
import type { LoyaltySettings } from './settings'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const S = settingsWith({
  referrals: {
    enabled: true,
    referrerReward: { kind: 'points', value: 200 },
    friendReward: { kind: 'percent', value: 10 },
    maxPerMember: 2,
    referrerTag: 'referrer',
    friendTag: 'referred',
    orderTag: 'referral-order',
    codeDays: 30,
    holdForReturns: true,
    shareChannels: [],
  },
})

const codeOf = async (t: Seed) =>
  (await run(t.storeId, (ctx) => ensureMember(ctx, t.customerId, T0))).referralCode

const attach = (
  t: Seed,
  friendId: string,
  code: string,
  s: LoyaltySettings = S,
  deviceId?: string,
) => run(t.storeId, (ctx) => attachReferral(ctx, { friendId, code, deviceId }, s, T0))

describe('a good referral', () => {
  it('friend gets a 10% code now; referrer gets 200 points after the friend’s order is delivered and kept', async () => {
    const t = await seed()
    const code = await codeOf(t)
    const friend = await addCustomer(t, { email: 'meera@example.com' })
    const ref = await attach(t, friend, code.toLowerCase())
    expect(ref).toMatchObject({ status: 'pending', referrerId: t.customerId, rejectReason: null })
    const [d] = await owner.select().from(discount)
    expect(d).toMatchObject({
      method: 'percent',
      value: 1_000,
      eligibleIds: [friend],
      usageLimit: 1,
    })
    const [fc] = await owner.select().from(customer).where(eq(customer.id, friend))
    expect(fc?.tags).toEqual(['referred'])
    // A second attach (sign-up, then checkout) changes nothing.
    expect((await attach(t, friend, code))?.id).toBe(ref?.id)
    const o = await deliveredOrder(t, 150_000, { customerId: friend, email: 'meera@example.com' })
    const moved = await run(t.storeId, (ctx) => referralOrderDelivered(ctx, o.orderId, S, T0))
    expect(moved?.status).toBe('friend_ordered')
    const [ot] = await owner.select().from(order).where(eq(order.id, o.orderId))
    expect(ot?.tags).toEqual(['referral-order'])
    expect(await run(t.storeId, (ctx) => completeDueReferrals(ctx, S, at(1)))).toBe(0)
    expect(await run(t.storeId, (ctx) => completeDueReferrals(ctx, S, at(30)))).toBe(1)
    expect(await run(t.storeId, (ctx) => completeDueReferrals(ctx, S, at(31)))).toBe(0)
    const points = await run(
      t.storeId,
      async (ctx) => (await pointsSummary(ctx, t.customerId, 0, at(31))).points,
    )
    expect(points).toBe(200)
    const [rc] = await owner.select().from(customer).where(eq(customer.id, t.customerId))
    expect(rc?.tags).toEqual(['referrer'])
  })

  it('points as the friend’s reward wait for their first order’s return window', async () => {
    const t = await seed()
    const s = settingsWith({
      referrals: { ...S.referrals, friendReward: { kind: 'points', value: 50 } },
    })
    const friend = await addCustomer(t, { email: 'meera@example.com' })
    await attach(t, friend, await codeOf(t), s)
    expect(await owner.select().from(discount)).toHaveLength(0)
    const o = await deliveredOrder(t, 150_000, { customerId: friend })
    await run(t.storeId, (ctx) => referralOrderDelivered(ctx, o.orderId, s, T0))
    const [e] = await owner.select().from(loyaltyEntry).where(eq(loyaltyEntry.customerId, friend))
    expect(e).toMatchObject({
      source: 'referral',
      status: 'pending',
      points: 50,
      orderId: o.orderId,
    })
  })
})

describe('fraud checks', () => {
  it('refuses self-referral, the same inbox, phone, address or device, and an existing customer', async () => {
    const t = await seed()
    const code = await codeOf(t)
    await owner
      .update(customer)
      .set({
        phoneIndex: 'p1',
        defaultAddress: { line1: '12 MG Road', pincode: '560001' } as never,
      })
      .where(eq(customer.id, t.customerId))
    expect((await attach(t, t.customerId, code))?.rejectReason).toBe('self')
    const alias = await addCustomer(t, { email: 'asha+2@example.com' })
    expect((await attach(t, alias, code))?.rejectReason).toBe('same_email')
    const phone = await addCustomer(t, { email: 'p@example.com', phoneIndex: 'p1' })
    expect((await attach(t, phone, code))?.rejectReason).toBe('same_phone')
    const home = await addCustomer(t, {
      email: 'h@example.com',
      defaultAddress: { line1: '12, mg road', pincode: '560001' } as never,
    })
    expect((await attach(t, home, code))?.rejectReason).toBe('same_address')
    const a = await addCustomer(t, { email: 'd1@example.com' })
    const b = await addCustomer(t, { email: 'd2@example.com' })
    expect((await attach(t, a, code, S, 'dev-1'))?.status).toBe('pending')
    expect((await attach(t, b, code, S, 'dev-1'))?.rejectReason).toBe('same_device')
    expect((await attach(t, t.otherId, code))?.status).toBe('pending')
    await deliveredOrder(t, 100_000, { customerId: t.otherId })
    const old = await addCustomer(t, { email: 'old@example.com' })
    await deliveredOrder(t, 100_000, { customerId: old })
    expect((await attach(t, old, code))?.rejectReason).toMatch(/existing_customer|limit/)
    // Only the two good referrals made codes.
    expect(await owner.select().from(discount)).toHaveLength(2)
  })

  it('a member can refer at most the limit; a leaked code works once per new customer', async () => {
    const t = await seed()
    const code = await codeOf(t)
    const f = await Promise.all(
      ['x1', 'x2', 'x3'].map((e) => addCustomer(t, { email: `${e}@example.com` })),
    )
    for (const id of f) await attach(t, id, code)
    const rows = await owner.select().from(loyaltyReferral)
    expect(rows.map((r) => r.rejectReason ?? r.status).sort()).toEqual([
      'limit',
      'pending',
      'pending',
    ])
    // Ravi's own code cannot re-refer a friend Asha already referred.
    const raviCode = (await run(t.storeId, (ctx) => ensureMember(ctx, t.otherId, T0))).referralCode
    expect((await attach(t, f[0] as string, raviCode))?.referrerId).toBe(t.customerId)
  })

  it('an unpaid or cancelled first order does not move the referral; a refunded one is rejected at the end', async () => {
    const t = await seed()
    const friend = await addCustomer(t, { email: 'meera@example.com' })
    await attach(t, friend, await codeOf(t))
    const unpaid = await deliveredOrder(t, 100_000, {
      customerId: friend,
      paymentMethod: 'razorpay',
      paymentStatus: 'unpaid',
    })
    expect(
      await run(t.storeId, (ctx) => referralOrderDelivered(ctx, unpaid.orderId, S, T0)),
    ).toBeNull()
    const ok = await deliveredOrder(t, 100_000, { customerId: friend })
    await run(t.storeId, (ctx) => referralOrderDelivered(ctx, ok.orderId, S, T0))
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, ok.orderId))
    expect(await run(t.storeId, (ctx) => completeDueReferrals(ctx, S, at(30)))).toBe(0)
    const [r] = await owner.select().from(loyaltyReferral)
    expect(r).toMatchObject({ status: 'rejected', rejectReason: 'order_not_kept' })
  })

  it('does nothing while referrals are off or for an unknown code', async () => {
    const t = await seed()
    const friend = await addCustomer(t, { email: 'meera@example.com' })
    expect(await attach(t, friend, await codeOf(t), settingsWith())).toBeNull()
    expect(await attach(t, friend, 'NOPE1234')).toBeNull()
  })
})

describe('the friend’s own first order', () => {
  const join = (t: Seed, friendId: string, code: string, orderId: string) =>
    run(t.storeId, (ctx) => attachReferral(ctx, { friendId, code, orderId }, S, T0))

  it('does not make them an existing customer, an earlier one does', async () => {
    const t = await seed()
    const code = await codeOf(t)
    const guest = await addCustomer(t, { email: 'guest@example.com' })
    const first = await deliveredOrder(t, 100_000, { customerId: guest, status: 'open' })
    expect((await join(t, guest, code, first.orderId))?.status).toBe('pending')

    await deliveredOrder(t, 100_000, { customerId: t.otherId })
    const second = await deliveredOrder(t, 100_000, { customerId: t.otherId })
    expect((await join(t, t.otherId, code, second.orderId))?.rejectReason).toBe('existing_customer')
  })
})

describe('the friend’s order comes back after the reward', () => {
  async function rewarded(t: Seed, s: LoyaltySettings) {
    const friend = await addCustomer(t, { email: 'meera@example.com' })
    await attach(t, friend, await codeOf(t), s)
    const o = await deliveredOrder(t, 150_000, { customerId: friend })
    await run(t.storeId, (ctx) => referralOrderDelivered(ctx, o.orderId, s, T0))
    expect(await run(t.storeId, (ctx) => completeDueReferrals(ctx, s, at(30)))).toBe(1)
    return o
  }
  const refundAll = (t: Seed, o: { orderId: string; paymentId: string }, amountPaise: number) =>
    owner.insert(refund).values({
      storeId: t.storeId,
      orderId: o.orderId,
      paymentId: o.paymentId,
      amountPaise,
      status: 'manual',
    })
  const undo = (t: Seed, orderId: string, s: LoyaltySettings) =>
    run(t.storeId, (ctx) => undoOrderReferral(ctx, orderId, s, at(31)))
  const held = (t: Seed) =>
    run(t.storeId, async (ctx) => (await pointsSummary(ctx, t.customerId, 0, at(31))).points)

  it('a part refund keeps the referrer’s points, a full one takes them back once', async () => {
    const t = await seed()
    const o = await rewarded(t, S)
    await refundAll(t, o, 50_000)
    expect(await undo(t, o.orderId, S)).toBe(false)
    expect(await held(t)).toBe(200)
    await refundAll(t, o, 100_000)
    expect(await undo(t, o.orderId, S)).toBe(true)
    expect(await undo(t, o.orderId, S)).toBe(false)
    expect(await held(t)).toBe(0)
    const [r] = await owner.select().from(loyaltyReferral)
    expect(r).toMatchObject({ status: 'rejected', rejectReason: 'order_not_kept' })
  })

  it('never takes more than the referrer still holds', async () => {
    const t = await seed()
    const o = await rewarded(t, S)
    await run(t.storeId, (ctx) =>
      takePoints(
        ctx,
        { customerId: t.customerId, points: 150, source: 'redemption', reason: 'Spent' },
        at(30),
      ),
    )
    await refundAll(t, o, 150_000)
    await undo(t, o.orderId, S)
    expect(await held(t)).toBe(0)
  })

  it('switches an unused reward code off', async () => {
    const t = await seed()
    const s = settingsWith({
      referrals: { ...S.referrals, referrerReward: { kind: 'percent', value: 15 } },
    })
    const o = await rewarded(t, s)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, o.orderId))
    expect(await undo(t, o.orderId, s)).toBe(true)
    const [d] = await owner.select().from(discount).where(eq(discount.value, 1_500))
    expect(d?.status).toBe('disabled')
  })
})
