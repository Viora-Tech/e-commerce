/** Payouts and clawbacks: only money that was really paid out is won back, and only once. */
import { createDb } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { reverseCommission } from '../src/commissions'
import { cancelPayout, createPayouts, markPayoutPaid, payoutCandidates } from '../src/payouts'
import { affiliateCommission } from '../src/schema'
import { newAffiliate, placeOrder, refundOrder, type Shop, seedShop, settings } from './fixtures'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const payoutSettings = { ...settings, minPayoutPaise: 0 }

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

let daysAgo = 0

/** An approved ₹100 commission on a delivered order (days apart: many at once look like a leak). */
async function earned(shop: Shop, couponCode: string | null) {
  const o = await placeOrder(shop, 1, {
    discountCode: couponCode,
    placedAt: new Date(Date.now() - 2 * daysAgo++ * 86_400_000),
    deliveredAt: new Date(Date.now() - 1000),
    fulfillmentStatus: 'delivered',
  })
  await shop.hook('order.paid', o.id)
  await shop.hook('order.delivered', o.id)
  expect(await shop.commission(o.id)).toMatchObject({ status: 'approved', commissionPaise: 100_00 })
  return o.id
}

const pay = (shop: Shop) =>
  shop.inStore(async (tx) => (await createPayouts(tx, shop.storeId, payoutSettings))[0])
const markPaid = (shop: Shop, id: string | undefined) =>
  shop.inStore((tx) => markPayoutPaid(tx, shop.storeId, id as string, 'UTR'))
const cancel = (shop: Shop, id: string | undefined) =>
  shop.inStore((tx) => cancelPayout(tx, id as string))
const reverse = (shop: Shop, orderId: string) =>
  shop.inStore((tx) => reverseCommission(tx, shop.storeId, orderId, 'refunded'))

describe('cancelling a payout', () => {
  it('pays the reduced commission next time and deducts nothing for money never paid', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await earned(shop, a.couponCode)
    await owner
      .update(affiliateCommission)
      .set({ tdsPaise: 20_00 })
      .where(eq(affiliateCommission.orderId, o))
    const p = await pay(shop)
    await refundOrder(shop, o, 295_00)
    await cancel(shop, p?.id)
    expect(await shop.commission(o)).toMatchObject({ commissionPaise: 75_00, clawbackPaise: 0 })
    expect(await pay(shop)).toMatchObject({
      grossPaise: 75_00,
      clawbackPaise: 0,
      // The TDS deducted at approval follows the smaller commission.
      tdsPaise: 15_00,
      netPaise: 60_00,
    })
  })

  it('leaves nothing owed for a commission reversed before it was paid', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const gone = await earned(shop, a.couponCode)
    const p = await pay(shop)
    await reverse(shop, gone)
    await cancel(shop, p?.id)
    await earned(shop, a.couponCode)
    expect(await pay(shop)).toMatchObject({ grossPaise: 100_00, clawbackPaise: 0 })
  })

  it('still recovers a clawback from an earlier paid payout', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const first = await earned(shop, a.couponCode)
    await markPaid(shop, (await pay(shop))?.id)
    await refundOrder(shop, first, 295_00)
    const second = await earned(shop, a.couponCode)
    const p = await pay(shop)
    expect(p).toMatchObject({ grossPaise: 100_00, clawbackPaise: 25_00 })
    await refundOrder(shop, second, 590_00)
    await cancel(shop, p?.id)
    expect(await pay(shop)).toMatchObject({ grossPaise: 50_00, clawbackPaise: 25_00 })
  })

  it('deducts from another payout only once the first one was really paid', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const first = await earned(shop, a.couponCode)
    const p1 = await pay(shop)
    await refundOrder(shop, first, 295_00)
    await earned(shop, a.couponCode)
    expect(await pay(shop)).toMatchObject({ grossPaise: 100_00, clawbackPaise: 0 })
    await markPaid(shop, p1?.id)
    await earned(shop, a.couponCode)
    expect(await pay(shop)).toMatchObject({ grossPaise: 100_00, clawbackPaise: 25_00 })
  })

  it('a clawback left behind by an older cancel is never charged', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await earned(shop, a.couponCode)
    await owner
      .update(affiliateCommission)
      .set({ commissionPaise: 75_00, clawbackPaise: 25_00 })
      .where(eq(affiliateCommission.orderId, o))
    const p = await pay(shop)
    expect(p).toMatchObject({ grossPaise: 75_00, clawbackPaise: 0 })
    await markPaid(shop, p?.id)
    await earned(shop, a.couponCode)
    expect(await pay(shop)).toMatchObject({ grossPaise: 100_00, clawbackPaise: 0 })
  })
})

describe('marking a payout paid', () => {
  it('keeps a reversed commission reversed and recovers its money exactly once', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const gone = await earned(shop, a.couponCode)
    const kept = await earned(shop, a.couponCode)
    const p = await pay(shop)
    await reverse(shop, gone)
    await markPaid(shop, p?.id)
    expect((await shop.commission(gone))?.status).toBe('reversed')
    expect((await shop.commission(kept))?.status).toBe('paid')
    // A late refund on the reversed order claws nothing back again.
    await refundOrder(shop, gone, 1180_00)
    expect((await shop.commission(gone))?.clawbackPaise).toBe(100_00)
    await earned(shop, a.couponCode)
    await earned(shop, a.couponCode)
    const next = await pay(shop)
    expect(next).toMatchObject({ grossPaise: 200_00, clawbackPaise: 100_00 })
    await markPaid(shop, next?.id)
    await earned(shop, a.couponCode)
    const [c] = await shop.inStore((tx) => payoutCandidates(tx, payoutSettings))
    expect(c?.clawbackPaise).toBe(0)
  })
})
