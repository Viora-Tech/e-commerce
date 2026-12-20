/** Cash on delivery earns at delivery, for the affiliate and at the rates of the day the order was placed. */
import { createDb, order, orderLine, outboxEvent, product } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { approveAffiliate, setAffiliateStatus } from '../src/affiliates'
import { rotateCoupon } from '../src/codes'
import { createProgram, defaultProgram, saveProgram, setAffiliateProgram } from '../src/programs'
import { affiliate, affiliateCommission, affiliateOrderTerms } from '../src/schema'
import type { ProgramRules } from '../src/settings'
import { loadAffiliateSettings, saveAffiliateSettings } from '../src/store-settings'
import { newAffiliate, newCustomer, placeOrder, type Shop, seedShop } from './fixtures'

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
const percent = (bp: number) => ({ type: 'percent', bp }) as const

/** The default program's rules from now on. */
const setRules = (shop: Shop, change: Partial<ProgramRules>) =>
  shop.inStore(async (tx) => {
    const p = await defaultProgram(tx, shop.storeId)
    await saveProgram(tx, shop.storeId, p.id, {
      name: p.name,
      slug: p.slug,
      rules: { ...p.rules, ...change },
    })
  })

/** A COD order on the affiliate's code, announced to the app as the worker does. */
async function codOrder(
  shop: Shop,
  discountCode: string | null,
  units: 1 | 2 = 1,
  over: Partial<typeof order.$inferInsert> = {},
) {
  const o = await placeOrder(shop, units, { discountCode, ...COD, ...over })
  await shop.hook('order.placed', o.id)
  return o
}

describe('the rates of the day a COD order was placed', () => {
  it.each([
    ['up', 2000],
    ['down', 100],
  ])('are used when the rate goes %s before delivery', async (_way, bp) => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await codOrder(shop, a.couponCode)
    await setRules(shop, { commission: percent(bp) })
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toMatchObject({ earnedPaise: 100_00, status: 'approved' })
    // A new order earns at the new rate.
    const next = await codOrder(shop, a.couponCode)
    await shop.hook('order.delivered', next.id)
    expect((await shop.commission(next.id))?.earnedPaise).toBe(bp * 10)
  })

  it("cover product rates and exclusions, and the affiliate's own rate", async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const [p] = await owner.select().from(product).where(eq(product.storeId, shop.storeId))
    const target = { target: 'product', id: p?.id as string, label: '' } as const
    await setRules(shop, { overrides: [{ ...target, rule: percent(3000) }] })
    const high = await codOrder(shop, a.couponCode)
    await setRules(shop, { overrides: [], excludes: [target] })
    const none = await codOrder(shop, a.couponCode)
    await setRules(shop, { excludes: [] })
    await owner
      .update(affiliate)
      .set({ rateOverride: percent(500) })
      .where(eq(affiliate.id, a.id))
    const own = await codOrder(shop, a.couponCode)
    await owner.update(affiliate).set({ rateOverride: null }).where(eq(affiliate.id, a.id))
    for (const o of [high, none, own]) await shop.hook('order.delivered', o.id)
    expect((await shop.commission(high.id))?.earnedPaise).toBe(300_00)
    expect(await shop.commission(none.id)).toBeNull()
    expect((await shop.commission(own.id))?.earnedPaise).toBe(50_00)
  })

  it('stay when the affiliate moves to another program', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await codOrder(shop, a.couponCode)
    const first = await shop.inStore((tx) => defaultProgram(tx, shop.storeId))
    await shop.inStore(async (tx) => {
      const p = await createProgram(tx, shop.storeId, {
        name: 'Other',
        slug: 'other',
        rules: { ...first.rules, commission: percent(5000) },
      })
      await setAffiliateProgram(tx, shop.storeId, a.id, p.id)
    })
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toMatchObject({
      earnedPaise: 100_00,
      programId: first.id,
    })
  })

  it('apply to the order as edited, before and after delivery', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await codOrder(shop, a.couponCode, 2)
    await setRules(shop, { commission: percent(5000) })
    // One of the two units is taken off before delivery.
    await owner.delete(orderLine).where(eq(orderLine.id, o.lineIds[1] as string))
    await owner
      .update(order)
      .set({ subtotalPaise: 1180_00, totalPaise: 1180_00 })
      .where(eq(order.id, o.id))
    await shop.hook('order.edited', o.id)
    expect(await shop.commission(o.id)).toBeNull()
    await shop.hook('order.delivered', o.id)
    expect((await shop.commission(o.id))?.earnedPaise).toBe(100_00)
    // Back to pending (a store with a hold), then two units again.
    await owner
      .update(affiliateCommission)
      .set({ status: 'pending' })
      .where(eq(affiliateCommission.orderId, o.id))
    await owner.update(orderLine).set({ quantity: 2 }).where(eq(orderLine.orderId, o.id))
    await owner
      .update(order)
      .set({ subtotalPaise: 2360_00, totalPaise: 2360_00 })
      .where(eq(order.id, o.id))
    await shop.hook('order.edited', o.id)
    expect((await shop.commission(o.id))?.commissionPaise).toBe(200_00)
  })
})

describe('the affiliate of the day a COD order was placed', () => {
  it('earns after their code is replaced', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await codOrder(shop, a.couponCode)
    await shop.inStore((tx) => rotateCoupon(tx, shop.storeId, a.id))
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toMatchObject({ affiliateId: a.id, source: 'coupon' })
  })

  it('earns nothing once suspended, and nobody else gets the order', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const other = await newAffiliate(shop, { email: 'other@example.com', name: 'Other' })
    const o = await codOrder(shop, a.couponCode, 1, {
      attribution: { channel: 'referral', ref: other.code, at: new Date().toISOString() },
    })
    await shop.inStore((tx) => setAffiliateStatus(tx, a.id, 'suspended'))
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toBeNull()
  })

  it("is nobody when the code was nobody's that day", async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    await shop.inStore((tx) => setAffiliateStatus(tx, a.id, 'suspended'))
    const o = await codOrder(shop, a.couponCode)
    await shop.inStore((tx) => approveAffiliate(tx, shop.storeId, a.id))
    await shop.hook('order.delivered', o.id)
    expect(await shop.commission(o.id)).toBeNull()
  })

  it('keeps a repeat buyer whose first COD order was still on its way', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    await setRules(shop, { scope: 'lifetime' })
    const customerId = await newCustomer(shop, 'buyer@example.com')
    const day = (n: number) => new Date(Date.now() - n * 86_400_000)
    const first = await codOrder(shop, a.couponCode, 1, { customerId, placedAt: day(3) })
    const second = await codOrder(shop, null, 1, { customerId, placedAt: day(2) })
    const third = await codOrder(shop, null, 1, { customerId, placedAt: day(1) })
    // The first order never earned yet, so nothing binds the buyer.
    await shop.hook('order.delivered', third.id)
    expect(await shop.commission(third.id)).toBeNull()
    await shop.hook('order.delivered', first.id)
    await shop.hook('order.delivered', second.id)
    expect(await shop.commission(second.id)).toMatchObject({
      affiliateId: a.id,
      source: 'lifetime',
    })
  })
})

describe('a program closed for a while', () => {
  it('still pays a COD order placed while it was open, and none placed while it was closed', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const setActive = (active: boolean) =>
      shop.inStore(async (tx) => {
        const now = await loadAffiliateSettings(tx, shop.storeId)
        await saveAffiliateSettings(tx, shop.storeId, { ...now, active })
      })
    const open = await codOrder(shop, a.couponCode)
    await setActive(false)
    const closed = await codOrder(shop, a.couponCode)
    await shop.hook('order.delivered', open.id)
    await setActive(true)
    await shop.hook('order.delivered', closed.id)
    expect((await shop.commission(open.id))?.earnedPaise).toBe(100_00)
    expect(await shop.commission(closed.id)).toBeNull()
  })
})

describe('what stays as it was', () => {
  it('shows nothing before delivery', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    await owner.delete(outboxEvent)
    const o = await codOrder(shop, a.couponCode)
    await shop.hook('order.placed', o.id)
    expect(await shop.commission(o.id)).toBeNull()
    expect(await owner.select().from(outboxEvent)).toHaveLength(0)
    expect(await owner.select().from(affiliateOrderTerms)).toHaveLength(1)
  })

  it('a prepaid order stores no terms and earns at the rate when it is paid', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode })
    await shop.hook('order.placed', o.id)
    expect(await owner.select().from(affiliateOrderTerms)).toHaveLength(0)
    await setRules(shop, { commission: percent(2000) })
    await shop.hook('order.paid', o.id)
    expect((await shop.commission(o.id))?.earnedPaise).toBe(200_00)
  })

  it('a COD order with no stored terms uses the rates at delivery', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const o = await placeOrder(shop, 1, { discountCode: a.couponCode, ...COD })
    await setRules(shop, { commission: percent(2000) })
    await shop.hook('order.delivered', o.id)
    expect((await shop.commission(o.id))?.earnedPaise).toBe(200_00)
  })
})
