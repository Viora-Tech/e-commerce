/** SOURCE OF TRUTH: market currency payment tests — WHAT: an order placed on a market abroad records its dollar figures, a provider that can charges dollars, a dollar capture marks the rupee order paid, a rupee or short report does not, and a refund goes back in dollars / WHY: the shopper on /us pays $, the store books ₹; every gateway amount must be compared and converted in the payment's own currency */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  market,
  order,
  payment,
  product,
  refund,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { CreatePaymentInput, RefundContext, WebhookEvent } from '@commerce/payments'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { placeOrderAndPay } from '../order/place-order'
import { refundPayment } from '../order/refund'
import { GatewayDouble } from './gateway-double.test-util'
import { handlePaymentWebhook } from './webhook'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** A gateway that charges a market's currency and says which currency each event is in. */
class AbroadGateway extends GatewayDouble {
  readonly chargesPresentment = true
  readonly refunds: { amountPaise: number; context?: RefundContext | undefined }[] = []
  override async refund(_id: string, amountPaise: number, _note?: string, context?: RefundContext) {
    this.refunds.push({ amountPaise, context })
    return { providerRefundId: `rf_${this.refunds.length}`, status: 'processed' as const }
  }
  captured(providerRef: string, amount: number, currency: string): string {
    const event: WebhookEvent = {
      type: 'payment.captured',
      providerRef,
      providerPaymentId: `pay_${providerRef}`,
      amountPaise: amount,
      currency,
      orderId: null,
      raw: {},
    }
    return JSON.stringify(event)
  }
  override parseWebhook({ rawBody }: { rawBody: string }) {
    const event = JSON.parse(rawBody) as WebhookEvent
    return { ok: true as const, eventId: `${event.type}:${rawBody.length}:${Math.random()}`, event }
  }
}

/** A store with a US market at a fixed 0.012 dollars per rupee and a ₹100 cart in it. */
async function seedUsCart() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'w' }).returning()
  if (!s) throw new Error('seed')
  const [m] = await owner
    .insert(market)
    .values({
      storeId: s.id,
      name: 'United States',
      handle: 'us',
      currency: 'USD',
      manualRate: '0.012',
    })
    .returning()
  if (!m) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Black', pricePaise: 10000 })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 5 })
  const [c] = await owner.insert(cart).values({ storeId: s.id, marketId: m.id }).returning()
  if (!c) throw new Error('seed')
  await owner.insert(cartLine).values({
    storeId: s.id,
    cartId: c.id,
    variantId: v.id,
    quantity: 1,
    unitPricePaise: 10000,
  })
  return { storeId: s.id, cartId: c.id, marketId: m.id }
}

const deliver = (storeId: string, gw: AbroadGateway, body: string) =>
  withStore(app, storeId, (tx) =>
    handlePaymentWebhook({ storeId, tx }, gw, { rawBody: body, headers: { sig: 'ok' } }),
  )

const orderRow = async (id: string) => (await owner.select().from(order).where(eq(order.id, id)))[0]
const paymentOf = async (orderId: string) =>
  (await owner.select().from(payment).where(eq(payment.orderId, orderId)))[0]

describe('paying an order abroad in its market currency', () => {
  it('records the dollar total and asks the gateway for dollars', async () => {
    const gw = new AbroadGateway()
    const { storeId, cartId } = await seedUsCart()
    const r = await placeOrderAndPay(app, storeId, { cartId, paymentProvider: gw })
    const o = await orderRow(r.orderId)
    expect(o).toMatchObject({
      totalPaise: 10000,
      presentmentCurrency: 'USD',
      presentmentTotalMinor: 120,
    })
    const asked = gw.created[0] as CreatePaymentInput
    expect(asked.amountPaise).toBe(10000)
    expect(asked.presentment).toEqual({ currency: 'USD', amountMinor: 120 })
    expect(await paymentOf(r.orderId)).toMatchObject({
      amountPaise: 10000,
      currency: 'USD',
      amountMinor: 120,
    })
  })

  it('a provider that only takes rupees is asked for rupees', async () => {
    const gw = new GatewayDouble()
    const { storeId, cartId } = await seedUsCart()
    const r = await placeOrderAndPay(app, storeId, { cartId, paymentProvider: gw })
    expect(gw.created[0]?.presentment).toBeUndefined()
    expect(await paymentOf(r.orderId)).toMatchObject({ currency: 'INR', amountMinor: null })
  })

  it('a dollar capture marks the rupee order paid; rupees or too few dollars do not', async () => {
    const gw = new AbroadGateway()
    const { storeId, cartId } = await seedUsCart()
    const r = await placeOrderAndPay(app, storeId, { cartId, paymentProvider: gw })
    const ref = (await paymentOf(r.orderId))?.providerRef as string

    await deliver(storeId, gw, gw.captured(ref, 10000, 'INR'))
    await deliver(storeId, gw, gw.captured(ref, 119, 'USD'))
    expect((await orderRow(r.orderId))?.paymentStatus).not.toBe('paid')

    await deliver(storeId, gw, gw.captured(ref, 120, 'USD'))
    expect((await orderRow(r.orderId))?.paymentStatus).toBe('paid')
  })

  it('refunds go back in dollars and add up to the dollars charged', async () => {
    const gw = new AbroadGateway()
    const { storeId, cartId } = await seedUsCart()
    const r = await placeOrderAndPay(app, storeId, { cartId, paymentProvider: gw })
    const p = await paymentOf(r.orderId)
    await deliver(storeId, gw, gw.captured(p?.providerRef as string, 120, 'USD'))

    for (const amountPaise of [3333, 3333, 3334]) {
      await withStore(app, storeId, (tx) =>
        refundPayment({ storeId, tx }, gw, { paymentId: p?.id as string, amountPaise }),
      )
    }
    const cents = gw.refunds.map((x) => x.context?.presentment?.amountMinor ?? 0)
    expect(cents.reduce((a, b) => a + b, 0)).toBe(120)
    expect(gw.refunds.every((x) => x.context?.presentment?.currency === 'USD')).toBe(true)
    const rows = await owner
      .select()
      .from(refund)
      .where(eq(refund.paymentId, p?.id as string))
    expect(rows.every((x) => x.currency === 'USD')).toBe(true)
    expect(rows.reduce((n, x) => n + (x.amountMinor ?? 0), 0)).toBe(120)
  })
})
