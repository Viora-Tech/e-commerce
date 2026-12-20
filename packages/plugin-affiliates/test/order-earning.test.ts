/** Which orders earn, for whom and how much: parcels that come back, replaced codes, unpaid deliveries. */
import { createDb, order, payment, returnRequest } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { rotateCoupon } from '../src/codes'
import { approveDueCommissions, countDueCommissions } from '../src/commissions'
import { createPayouts, markPayoutPaid } from '../src/payouts'
import { affiliateCommission } from '../src/schema'
import {
  newAffiliate,
  placeOrder,
  refundOrder,
  rto,
  type Shop,
  seedShop,
  settings,
  ship,
  shipParcels,
} from './fixtures'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const COD = { paymentMethod: 'cod', paymentStatus: 'unpaid' } as const

/** A two-parcel order (₹200 commission) on the affiliate's code. */
async function twoParcels(shop: Shop, over: Partial<typeof order.$inferInsert> = {}) {
  const a = await newAffiliate(shop)
  const o = await placeOrder(shop, 2, { discountCode: a.couponCode, ...over })
  const [one, two] = await shipParcels(shop, o.id, o.lineIds)
  if (!one || !two) throw new Error('seed')
  return { o, one, two }
}

describe('a parcel that came back', () => {
  it('reverses its share while the other parcel is delivered or on the way', async () => {
    const shop = await seedShop(owner, app)
    const { o, one, two } = await twoParcels(shop)
    await shop.hook('order.paid', o.id)
    await rto(shop, o.id, one.shipmentId, [one.lineId], 'shipped')
    expect(await shop.commission(o.id)).toMatchObject({
      status: 'pending',
      commissionPaise: 100_00,
    })
    // The same event again changes nothing; the second parcel back leaves nothing.
    await shop.hook('order.rto', o.id)
    expect((await shop.commission(o.id))?.commissionPaise).toBe(100_00)
    await rto(shop, o.id, two.shipmentId, [two.lineId], 'returned')
    expect(await shop.commission(o.id)).toMatchObject({ status: 'reversed', reversedReason: 'rto' })
  })

  it('reverses the whole commission when the only parcel came back', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode })
    const [only] = await shipParcels(shop, o.id, o.lineIds)
    await shop.hook('order.paid', o.id)
    await rto(shop, o.id, only?.shipmentId as string, o.lineIds, 'returned')
    expect(await shop.commission(o.id)).toMatchObject({ status: 'reversed', reversedReason: 'rto' })
  })

  it.each([
    ['settled on the return', true],
    ['made on the order page', false],
  ])('does not count the returned parcel twice when its refund is %s', async (_how, linked) => {
    const shop = await seedShop(owner, app)
    const { o, one } = await twoParcels(shop)
    await shop.hook('order.paid', o.id)
    const task = await rto(shop, o.id, one.shipmentId, [one.lineId], 'partially_delivered')
    await refundOrder(shop, o.id, 1180_00, linked ? task : '')
    expect((await shop.commission(o.id))?.commissionPaise).toBe(100_00)
    // Half of the delivered parcel's price goes back as well.
    await refundOrder(shop, o.id, 590_00)
    expect((await shop.commission(o.id))?.commissionPaise).toBe(50_00)
  })

  it('credits a COD order only for the parcel that was delivered, less its own refund', async () => {
    const shop = await seedShop(owner, app)
    const { o, one } = await twoParcels(shop, COD)
    await rto(shop, o.id, one.shipmentId, [one.lineId], 'partially_delivered')
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toMatchObject({
      earnedPaise: 200_00,
      commissionPaise: 100_00,
    })
    await refundOrder(shop, o.id, 590_00)
    expect((await shop.commission(o.id))?.commissionPaise).toBe(50_00)
  })

  it.each(['re-ship', 'new label'])(
    'credits in full a COD parcel sent out again by %s',
    async (how) => {
      const shop = await seedShop(owner, app)
      const { o, one } = await twoParcels(shop, COD)
      const task = await rto(shop, o.id, one.shipmentId, [one.lineId], 'partially_delivered')
      if (how === 'new label') await ship(shop, o.id, one.parcelId)
      else {
        await owner
          .update(returnRequest)
          .set({ status: 'resolved', resolution: 'reship' })
          .where(eq(returnRequest.id, task))
      }
      await shop.hook('order.delivered', o.id)
      expect((await shop.commission(o.id))?.commissionPaise).toBe(200_00)
    },
  )

  it('keeps the share off when the order is edited later', async () => {
    const shop = await seedShop(owner, app)
    const { o, one } = await twoParcels(shop)
    await shop.hook('order.paid', o.id)
    await rto(shop, o.id, one.shipmentId, [one.lineId], 'partially_delivered')
    await shop.hook('order.edited', o.id)
    expect((await shop.commission(o.id))?.commissionPaise).toBe(100_00)
  })

  it('wins back only the share of a commission already paid out', async () => {
    const shop = await seedShop(owner, app)
    const { o, one } = await twoParcels(shop)
    await shop.hook('order.paid', o.id)
    await owner
      .update(affiliateCommission)
      .set({ status: 'approved', approvedAt: new Date() })
      .where(eq(affiliateCommission.orderId, o.id))
    await shop.inStore(async (tx) => {
      const [p] = await createPayouts(tx, shop.storeId, { ...settings, minPayoutPaise: 0 })
      await markPayoutPaid(tx, shop.storeId, p?.id as string, 'UTR')
    })
    await rto(shop, o.id, one.shipmentId, [one.lineId], 'partially_delivered')
    expect(await shop.commission(o.id)).toMatchObject({ status: 'paid', clawbackPaise: 100_00 })
  })
})

describe('a code replaced after the order', () => {
  it('still credits the affiliate whose code the COD order used', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode, ...COD })
    const next = await shop.inStore((tx) => rotateCoupon(tx, shop.storeId, a.id))
    expect(next.couponCode).not.toBe(a.couponCode)
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toMatchObject({ affiliateId: a.id, source: 'coupon' })
  })

  it('does not credit an order placed after the code was retired', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    await shop.inStore((tx) => rotateCoupon(tx, shop.storeId, a.id))
    const o = await placeOrder(shop, 1, {
      discountCode: a.couponCode,
      placedAt: new Date(Date.now() + 60_000),
    })
    await shop.hook('order.paid', o.id)
    expect(await shop.commission(o.id)).toBeNull()
  })
})

describe('a delivered order that is not paid', () => {
  it('earns nothing until it is paid, then goes through the hold', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, {
      discountCode: a.couponCode,
      paymentMethod: 'manual',
      paymentStatus: 'unpaid',
      fulfillmentStatus: 'delivered',
      deliveredAt: new Date(Date.now() - 1000),
    })
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toBeNull()
    await owner
      .update(order)
      .set({ paymentStatus: 'paid', checkoutPaidAt: new Date() })
      .where(eq(order.id, o.id))
    await shop.hook('order.paid', o.id)
    const c = await shop.commission(o.id)
    expect(c?.status).toBe('pending')
    expect(c?.eligibleAt).not.toBeNull()
    const r = await shop.inStore((tx) => approveDueCommissions(tx, shop.storeId, settings))
    expect(r.approved).toBe(1)
  })

  it('a cash on delivery order still earns on delivery', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode, ...COD })
    await shop.hook('order.delivered', o.id)
    expect((await shop.commission(o.id))?.status).toBe('approved')
  })

  it('does not approve a commission recorded earlier on an unpaid order', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode })
    await shop.hook('order.paid', o.id)
    await owner.update(order).set({ paymentStatus: 'unpaid' }).where(eq(order.id, o.id))
    await owner
      .update(affiliateCommission)
      .set({ deliveredAt: new Date(), eligibleAt: new Date(Date.now() - 1000) })
      .where(eq(affiliateCommission.orderId, o.id))
    const r = await shop.inStore(async (tx) => ({
      due: await countDueCommissions(tx),
      ...(await approveDueCommissions(tx, shop.storeId, settings)),
    }))
    expect(r).toEqual({ due: 0, approved: 0, reversed: 0 })
  })
})

describe('a second payment for the same order', () => {
  it('does not touch the commission when it is sent back; a real refund still does', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode })
    await shop.hook('order.paid', o.id)
    const before = (await shop.commission(o.id))?.commissionPaise as number
    const [extra] = await owner
      .insert(payment)
      .values({
        storeId: shop.storeId,
        orderId: o.id,
        provider: 'razorpay',
        providerRef: 'pay_second',
        amountPaise: 1180_00,
        status: 'captured',
        refundNeeded: true,
      })
      .returning()
    await refundOrder(shop, o.id, 1180_00)
    expect(await shop.commission(o.id)).toMatchObject({
      status: 'pending',
      commissionPaise: before,
    })
    await owner
      .update(payment)
      .set({ refundNeeded: false })
      .where(eq(payment.id, extra?.id as string))
    await shop.hook('refund.created', o.id)
    expect((await shop.commission(o.id))?.status).toBe('reversed')
  })
})
