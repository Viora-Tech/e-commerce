/** SOURCE OF TRUTH: tests for paid checkout drafts — WHAT: a draft the gateway says was paid becomes an order without a webhook, an unpaid one stays, and the gateway is asked less often with age / WHY: a shopper who paid and closed the gateway's page must get their order */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  order,
  payment,
  product,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { placeOrderAndPay } from '../order/place-order'
import { draftCheckDue, recoverPaidCheckoutDrafts, withSwitchedOffGateways } from './draft-recovery'
import { GatewayDouble } from './gateway-double.test-util'
import { parsePaymentSettings } from './settings'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const must = <T>(v: T | undefined): T => {
  if (!v) throw new Error('seed')
  return v
}

/** One checkout draft waiting on the gateway, and the time `minutes` after its try started. */
async function draft(gw: GatewayDouble) {
  const s = must(
    (
      await owner
        .insert(store)
        .values({ slug: 'shop', name: 'Shop', payments: { unpaidAsDrafts: 'on' } })
        .returning()
    )[0],
  )
  const p = must(
    (
      await owner
        .insert(product)
        .values({ storeId: s.id, handle: 'grip', title: 'Grip', status: 'active' })
        .returning()
    )[0],
  )
  const v = must(
    (
      await owner
        .insert(variant)
        .values({ storeId: s.id, productId: p.id, title: 'Black', pricePaise: 99900 })
        .returning()
    )[0],
  )
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 5 })
  const c = must((await owner.insert(cart).values({ storeId: s.id }).returning())[0])
  await owner.insert(cartLine).values({
    storeId: s.id,
    cartId: c.id,
    variantId: v.id,
    quantity: 1,
    unitPricePaise: 99900,
  })
  const { orderId } = await placeOrderAndPay(app, s.id, {
    cartId: c.id,
    paymentProvider: gw,
    checkout: {
      name: 'Shopper',
      email: 'shopper@example.com',
      phone: '9876543210',
      address: { line1: '12 MG Road', city: 'Bengaluru', stateCode: 'KA', pincode: '560001' },
    },
  })
  const pay = must((await owner.select().from(payment).where(eq(payment.orderId, orderId)))[0])
  const after = (minutes: number) => new Date(pay.createdAt.getTime() + minutes * 60_000)
  const read = async () => must((await owner.select().from(order).where(eq(order.id, orderId)))[0])
  return { storeId: s.id, orderId, ref: pay.providerRef, after, read }
}

describe('recoverPaidCheckoutDrafts', () => {
  it('turns a paid draft into an order once, with no webhook', async () => {
    const gw = new GatewayDouble()
    const d = await draft(gw)
    expect((await d.read()).status).toBe('draft')
    gw.status.set(d.ref, 'captured')

    const first = await recoverPaidCheckoutDrafts(app, d.storeId, [gw], d.after(5))
    expect(first).toEqual([{ orderId: d.orderId, result: 'paid' }])
    const o = await d.read()
    expect(o.status).toBe('open')
    expect(o.number).toBeGreaterThan(0)
    expect(o.checkoutPaidAt).not.toBeNull()

    expect(await recoverPaidCheckoutDrafts(app, d.storeId, [gw], d.after(10))).toEqual([])
  })

  it('leaves an unpaid draft alone, and one whose gateway is down or gone', async () => {
    const gw = new GatewayDouble()
    const d = await draft(gw)
    const run = (providers: GatewayDouble[]) =>
      recoverPaidCheckoutDrafts(app, d.storeId, providers, d.after(5))
    expect(await run([gw])).toEqual([{ orderId: d.orderId, result: 'unpaid' }])
    expect((await run([]))[0]?.result).toBe('skipped')
    gw.fetchFails = true
    expect((await run([gw]))[0]?.reason).toContain('gateway down')
    expect((await d.read()).status).toBe('draft')
  })

  it('does not ask between the due minutes', async () => {
    const gw = new GatewayDouble()
    const d = await draft(gw)
    gw.status.set(d.ref, 'captured')
    expect(await recoverPaidCheckoutDrafts(app, d.storeId, [gw], d.after(3))).toEqual([])
    expect(await recoverPaidCheckoutDrafts(app, d.storeId, [gw], d.after(61))).toEqual([])
  })
})

describe('draftCheckDue', () => {
  it('asks every 5 minutes, then hourly, then daily, up to 7 days', () => {
    const due = (m: number) => draftCheckDue(m)
    expect([0, 4, 5, 6, 60.5, 65, 120, 1440, 1500, 2880, 10_080, 11_520].map(due)).toEqual([
      false,
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
      true,
      true,
      false,
    ])
  })
})

describe('withSwitchedOffGateways', () => {
  it('adds a switched-off gateway back, for asking only', () => {
    const settings = parsePaymentSettings({
      enabled: ['razorpay'],
      providers: {},
      adjustments: {},
      inactive: { snapmint: ['snapmint'] },
    })
    const back = withSwitchedOffGateways(settings)
    expect(back.enabled).toEqual(['razorpay', 'snapmint'])
    expect(back.inactive).toEqual({})
    expect(settings.enabled).toEqual(['razorpay'])
  })
})
