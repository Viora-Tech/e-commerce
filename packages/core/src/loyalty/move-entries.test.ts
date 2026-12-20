/** SOURCE OF TRUTH: loyalty entries changing customer tests — WHAT: "Change customer" moves an order's waiting points (never a once-only bonus the new customer cannot have), and a customer merge with the same once-only points on both sides keeps one set / WHY: waiting points were credited to the old customer, and such a merge failed on the once-only index */
import { customer, loyaltyEntry, loyaltyReferral } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { mergeCustomers } from '../customers/merge'
import { storeCreditOf } from '../customers/store-credit'
import { moveOrderToCustomer } from '../order/change-customer'
import { addPoints, takePoints } from './balance'
import { creditDueEntry, duePointEntryIds, planOrderPoints } from './earn'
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
import { planFirstOrderBonus } from './grants'
import { pointsSummary } from './ledger'
import { ensureMember } from './member'
import { attachReferral, referralOrderDelivered } from './referrals'
import { saveEarnRule } from './rules'
import type { LoyaltySettings } from './settings'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const S = settingsWith({ expiryMonths: 24 })
const LEDGER = settingsWith({ expiryMonths: 24, pointsAsStoreCredit: false })

const points = (t: Seed, id: string) =>
  run(t.storeId, async (ctx) => (await pointsSummary(ctx, id, 0)).points)
const entriesOf = (customerId: string) =>
  owner.select().from(loyaltyEntry).where(eq(loyaltyEntry.customerId, customerId))

describe('"Change customer" on an order', () => {
  const move = (t: Seed, orderId: string) =>
    run(t.storeId, (ctx) =>
      moveOrderToCustomer(ctx, { orderId, customerId: t.otherId, author: 'owner@w.in' }),
    )
  const firstOrderRule = (t: Seed) =>
    run(t.storeId, (ctx) =>
      saveEarnRule(ctx, null, { type: 'first_order', title: 'First order', points: 50 }, T0),
    )

  it('its waiting points are credited to the new customer', async () => {
    const t = await seed()
    const o = await deliveredOrder(t, 250_000)
    await run(t.storeId, (ctx) => planOrderPoints(ctx, o.orderId, S, T0))
    await move(t, o.orderId)
    for (const id of await run(t.storeId, (ctx) => duePointEntryIds(ctx, at(30)))) {
      await run(t.storeId, (ctx) => creditDueEntry(ctx, id, S, at(30)))
    }
    expect(await points(t, t.customerId)).toBe(0)
    expect(await points(t, t.otherId)).toBe(25)
  })

  it('a first order bonus moves only when it is their first order too', async () => {
    const t = await seed()
    await firstOrderRule(t)
    const mine = await deliveredOrder(t, 250_000)
    await run(t.storeId, (ctx) => planFirstOrderBonus(ctx, mine.orderId, S, T0))
    await deliveredOrder(t, 100_000, { customerId: t.otherId, placedAt: at(-5) })
    await move(t, mine.orderId)
    expect(await entriesOf(t.otherId)).toHaveLength(0)
    expect((await entriesOf(t.customerId))[0]).toMatchObject({ status: 'cancelled', earnKey: null })
    // Asha's next order can still earn it.
    const next = await deliveredOrder(t, 250_000, { placedAt: at(1) })
    expect(
      (await run(t.storeId, (ctx) => planFirstOrderBonus(ctx, next.orderId, S, at(2))))?.points,
    ).toBe(50)
  })

  it('a friend’s referral waits for their own next order', async () => {
    const t = await seed()
    const s = settingsWith({
      referrals: {
        ...S.referrals,
        enabled: true,
        friendReward: { kind: 'points', value: 40 },
        referrerReward: { kind: 'points', value: 100 },
      },
    })
    const [host] = await owner
      .insert(customer)
      .values({ storeId: t.storeId, email: 'host@example.com' })
      .returning()
    const { referralCode } = await run(t.storeId, (ctx) => ensureMember(ctx, host?.id as string))
    await run(t.storeId, (ctx) =>
      attachReferral(ctx, { friendId: t.customerId, code: referralCode }, s, T0),
    )
    const o = await deliveredOrder(t, 250_000)
    await run(t.storeId, (ctx) => referralOrderDelivered(ctx, o.orderId, s, T0))
    await move(t, o.orderId)
    const [ref] = await owner.select().from(loyaltyReferral)
    expect(ref).toMatchObject({ status: 'pending', friendOrderId: null })
    expect(await entriesOf(t.otherId)).toHaveLength(0)
    const next = await deliveredOrder(t, 250_000)
    await run(t.storeId, (ctx) => referralOrderDelivered(ctx, next.orderId, s, at(1)))
    const waiting = (await entriesOf(t.customerId)).filter((e) => e.status === 'pending')
    expect(waiting.map((e) => e.points)).toEqual([40])
  })
})

describe('merging two customers with the same once-only points', () => {
  const grant = (
    t: Seed,
    customerId: string,
    earnKey: string | null,
    n: number,
    s: LoyaltySettings,
  ) =>
    run(t.storeId, (ctx) =>
      addPoints(
        ctx,
        { customerId, points: n, source: earnKey ? 'rule' : 'adjustment', reason: 'x', earnKey },
        s,
      ),
    )
  const merge = (t: Seed) =>
    run(t.storeId, (ctx) =>
      mergeCustomers(ctx, {
        keepId: t.otherId,
        mergeId: t.customerId,
        actor: { type: 'staff', id: 'u1', label: 'owner@w.in' },
      }),
    )

  it.each([
    ['as store credit', S],
    ['in the ledger only', LEDGER],
  ])('keeps one set and every other point (%s)', async (_name, s) => {
    const t = await seed()
    await grant(t, t.otherId, 'signup', 100, s)
    await grant(t, t.customerId, 'signup', 100, s)
    await grant(t, t.customerId, null, 30, s)
    const r = await merge(t)
    expect(r.ok).toBe(true)
    expect(await points(t, t.otherId)).toBe(130)
    expect(await entriesOf(t.customerId)).toHaveLength(0)
    const keyed = await owner
      .select()
      .from(loyaltyEntry)
      .where(and(eq(loyaltyEntry.customerId, t.otherId), eq(loyaltyEntry.earnKey, 'signup')))
    expect(keyed).toHaveLength(1)
  })

  it('takes only what is left of the second set', async () => {
    const t = await seed()
    await grant(t, t.otherId, 'signup', 100, S)
    await grant(t, t.customerId, 'signup', 100, S)
    await run(t.storeId, (ctx) =>
      takePoints(ctx, {
        customerId: t.customerId,
        points: 80,
        source: 'redemption',
        reason: 'Spent',
      }),
    )
    await merge(t)
    expect(await points(t, t.otherId)).toBe(100)
  })

  it('a cancelled one on the kept side gives way; waiting duplicates are cancelled', async () => {
    const t = await seed()
    const waiting = (customerId: string, earnKey: string, status: 'pending' | 'cancelled') =>
      owner.insert(loyaltyEntry).values({
        storeId: t.storeId,
        customerId,
        source: 'rule',
        status,
        points: 50,
        reason: 'x',
        earnKey,
        availableAt: at(400),
      })
    await waiting(t.otherId, 'first_order', 'cancelled')
    await waiting(t.customerId, 'first_order', 'pending')
    await waiting(t.otherId, 'newsletter', 'pending')
    await waiting(t.customerId, 'newsletter', 'pending')
    await merge(t)
    const live = (await entriesOf(t.otherId)).filter((e) => e.status === 'pending')
    expect(live.map((e) => e.earnKey).sort()).toEqual(['first_order', 'newsletter'])
  })

  it('a review of the same product counts once', async () => {
    const t = await seed()
    for (const id of [t.otherId, t.customerId]) {
      const row = await grant(t, id, null, 25, S)
      await owner
        .update(loyaltyEntry)
        .set({ source: 'review', productId: t.productId })
        .where(eq(loyaltyEntry.id, row.id))
    }
    await merge(t)
    expect(await points(t, t.otherId)).toBe(25)
    const credit = await run(t.storeId, (ctx) => storeCreditOf(ctx, t.otherId))
    expect(credit.balancePaise).toBe(2_500)
  })
})
