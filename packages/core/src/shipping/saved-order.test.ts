/** SOURCE OF TRUTH: tests for orders ShipGlobal saved and was not paid for — WHAT: the real ShipGlobal adapter against a pretend ShipGlobal (injected fetch) and a real database: a second click, two at once, split orders, bulk, cancelled orders / WHY: what matters is what survives the booking's rollback */
import {
  address,
  courierSavedOrder,
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  order,
  orderLine,
  orderNote,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { type CourierError, FakeShippingProvider } from '@commerce/shipping'
import { ShipglobalProvider } from '@commerce/shipping-shipglobal'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { ensureFulfillmentOrders } from '../order/fulfillment-orders'
import { cancelSavedOrders, savedCourierOrdersFor } from './saved-order'
import { type CreateShipmentOptions, createShipmentForOrder } from './shipments'
import { bulkCreateShipments } from './shipments-bulk'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** ShipGlobal with a wallet: gives each new order a number, and takes money for a label. */
function shipglobal(wallet: { money: boolean }) {
  const calls: string[] = []
  const orders: { number: string; paid: boolean; cancelled: boolean }[] = []
  /** Set to make getLabel never answer; `true` still takes the money. */
  const silent: { on: boolean; pays: boolean } = { on: false, pays: false }
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
  const provider = new ShipglobalProvider({
    username: 'u',
    password: 'p',
    originPincode: '131028',
    originCity: 'Sonipat',
    service: 'ShipGlobal Direct',
    fetchImpl: async (input, init) => {
      const path = String(input).split('/').at(-1) as string
      const body = JSON.parse(String(init?.body)) as { tracking?: string }
      calls.push(path)
      if (path === 'add') {
        const number = `SG3260708629527${orders.length}`
        orders.push({ number, paid: false, cancelled: false })
        return json({ success: true, data: { order: { tracking_no: number } } })
      }
      const it = orders.find((o) => o.number === body.tracking)
      if (!it) return json({ success: false, error: 'Unknown order' })
      if (path === 'tracking') {
        const codes = it.paid ? ['SGE_001', 'SGE_101'] : []
        return json({
          success: true,
          data: { awbEvents: codes.map((awb_event_code) => ({ awb_event_code })) },
        })
      }
      if (path === 'cancelRefundOrder') {
        it.cancelled = true
        return json({ success: true, msg: 'Order Cancelled Successfully' })
      }
      if (silent.on) {
        it.paid = silent.pays
        throw new DOMException('timed out', 'TimeoutError')
      }
      if (!wallet.money) return json({ success: false, error: 'Insufficient wallet balance' })
      it.paid = true
      return json({ success: true, tracking: it.number })
    },
  })
  return { provider, calls, orders, silent }
}

async function seedOrder(units = 1) {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  const storeId = s?.id as string
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Jane Doe',
      line1: '116 Marine Dr',
      city: 'Graford',
      stateCode: 'TX',
      pincode: '76449',
      country: 'US',
      phone: '+19402825665',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 7,
      status: 'open',
      paymentStatus: 'paid',
      subtotalPaise: 199900 * units,
      totalPaise: 199900 * units,
      paymentMethod: 'razorpay',
      email: 'jane@example.com',
      shippingAddressId: a?.id,
    })
    .returning()
  const orderId = o?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'p', title: 'Pad', status: 'active', hsCode: '39269099' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Default', pricePaise: 199900 })
    .returning()
  await owner.insert(orderLine).values({
    storeId,
    orderId,
    variantId: v?.id as string,
    title: 'Pad',
    variantTitle: 'Default',
    quantity: units,
    unitPricePaise: 199900,
    hsCode: '39269099',
  })
  return { storeId, orderId }
}

type At = { storeId: string; orderId: string }

/** As the API books: a refused booking throws out of the transaction, which rolls back. */
const book = (at: At, provider: ShipglobalProvider, options: CreateShipmentOptions = {}) =>
  withStore(app, at.storeId, (tx) =>
    createShipmentForOrder({ storeId: at.storeId, tx }, provider, at.orderId, options),
  )
const refusal = (booking: Promise<unknown>) =>
  booking.then(
    () => {
      throw new Error('it booked')
    },
    (e) => e as CourierError,
  )
const waiting = () => owner.select().from(courierSavedOrder)
const count = (calls: string[], path: string) => calls.filter((c) => c === path).length

/** Splits a two-unit order into two parcels of one unit; their ids. */
async function splitInTwo(at: At): Promise<[string, string]> {
  await withStore(app, at.storeId, (tx) =>
    ensureFulfillmentOrders({ storeId: at.storeId, tx }, at.orderId),
  )
  const [first] = await owner.select().from(fulfillmentOrder)
  if (!first) throw new Error('no parcel')
  const { id: _, ...copy } = first
  const [second] = await owner
    .insert(fulfillmentOrder)
    .values({ ...copy, position: 2 })
    .returning()
  const [line] = await owner.select().from(fulfillmentOrderLine)
  if (!second || !line) throw new Error('no parcel line')
  const { id: __, ...lineCopy } = line
  await owner.update(fulfillmentOrderLine).set({ quantity: 1 })
  await owner
    .insert(fulfillmentOrderLine)
    .values({ ...lineCopy, quantity: 1, fulfillmentOrderId: second.id })
  return [first.id, second.id]
}

describe('booking again after ShipGlobal saved the order', () => {
  it('pays for the same order once there is money, and forgets it', async () => {
    const at = await seedOrder()
    const wallet = { money: false }
    const sg = shipglobal(wallet)
    const err = await refusal(book(at, sg.provider))
    expect(err.detail).toMatchObject({ step: 'add_money', number: 'SG32607086295270' })
    // The booking rolled back; what ShipGlobal did is still known.
    expect(await owner.select().from(shipment)).toHaveLength(0)
    expect(await waiting()).toMatchObject([
      { orderId: at.orderId, provider: 'shipglobal', payment: 'unpaid' },
    ])

    wallet.money = true
    const row = await book(at, sg.provider)
    expect(row.waybill).toBe('SG32607086295270')
    expect(sg.orders).toHaveLength(1)
    expect(await waiting()).toHaveLength(0)
  })

  it('adds one order for two clicks at the same moment', async () => {
    const at = await seedOrder()
    const sg = shipglobal({ money: false })
    const [a, b] = await Promise.all([
      refusal(book(at, sg.provider)),
      refusal(book(at, sg.provider)),
    ])
    expect([a.detail, b.detail]).toMatchObject([{ step: 'add_money' }, { step: 'add_money' }])
    expect(count(sg.calls, 'add')).toBe(1)
  })

  it('works the same when bulk booking catches the refusal', async () => {
    const at = await seedOrder()
    const wallet = { money: false }
    const sg = shipglobal(wallet)
    const bulk = () =>
      withStore(app, at.storeId, (tx) =>
        bulkCreateShipments({ storeId: at.storeId, tx }, sg.provider, [at.orderId]),
      )
    const [refused] = await bulk()
    expect(refused?.error).toMatch(/Add money to your ShipGlobal wallet/)
    wallet.money = true
    expect((await bulk())[0]).toMatchObject({ ok: true, waybill: 'SG32607086295270' })
    // And a third time: the booked shipment is reused, nothing is added or paid.
    expect((await bulk())[0]).toMatchObject({ ok: true, waybill: 'SG32607086295270' })
    expect(count(sg.calls, 'add')).toBe(1)
    expect(await waiting()).toHaveLength(0)
  })

  it('records a label that was paid although ShipGlobal never answered', async () => {
    const at = await seedOrder()
    const sg = shipglobal({ money: true })
    Object.assign(sg.silent, { on: true, pays: true })
    await refusal(book(at, sg.provider))
    sg.silent.on = false
    expect((await book(at, sg.provider)).waybill).toBe('SG32607086295270')
    expect(count(sg.calls, 'getLabel')).toBe(1)
  })

  it('still knows the order when our own save fails after the label was paid', async () => {
    const at = await seedOrder()
    const sg = shipglobal({ money: true })
    await expect(
      withStore(app, at.storeId, async (tx) => {
        await createShipmentForOrder({ storeId: at.storeId, tx }, sg.provider, at.orderId)
        throw new Error('the server stopped')
      }),
    ).rejects.toThrow('the server stopped')
    expect(await waiting()).toMatchObject([{ payment: 'unclear' }])
    await book(at, sg.provider)
    expect(sg.orders).toHaveLength(1)
    expect(count(sg.calls, 'getLabel')).toBe(1)
  })

  it('replaces the saved order when the weight changed', async () => {
    const at = await seedOrder()
    const wallet = { money: false }
    const sg = shipglobal(wallet)
    await refusal(book(at, sg.provider))
    wallet.money = true
    const row = await book(at, sg.provider, { weightGrams: 2000 })
    expect(row.waybill).toBe('SG32607086295271')
    expect(sg.orders.map((o) => o.cancelled)).toEqual([true, false])
    expect(await waiting()).toHaveLength(0)
  })

  it('leaves it out once its number was typed in by hand', async () => {
    const at = await seedOrder()
    const sg = shipglobal({ money: false })
    await refusal(book(at, sg.provider))
    await owner.insert(shipment).values({
      storeId: at.storeId,
      orderId: at.orderId,
      provider: 'manual',
      waybill: 'SG32607086295270',
    })
    const saved = await withStore(app, at.storeId, (tx) =>
      savedCourierOrdersFor({ storeId: at.storeId, tx }, [at.orderId]),
    )
    expect(saved).toEqual([])
  })
})

describe('split orders', () => {
  it('never pays for one parcel with the other parcel’s order', async () => {
    const at = await seedOrder(2)
    const [one, two] = await splitInTwo(at)
    const wallet = { money: false }
    const sg = shipglobal(wallet)
    await refusal(book(at, sg.provider, { fulfillmentOrderId: one }))
    await refusal(book(at, sg.provider, { fulfillmentOrderId: two }))
    expect(sg.orders).toHaveLength(2)
    expect((await waiting()).map((r) => r.fulfillmentOrderId).sort()).toEqual([one, two].sort())

    wallet.money = true
    const second = await book(at, sg.provider, { fulfillmentOrderId: two })
    const first = await book(at, sg.provider, { fulfillmentOrderId: one })
    expect([first.waybill, second.waybill]).toEqual(['SG32607086295270', 'SG32607086295271'])
    expect(sg.orders.every((o) => o.paid && !o.cancelled)).toBe(true)
  })

  it('cancels the saved order of a parcel that is gone', async () => {
    const at = await seedOrder(2)
    const [one, two] = await splitInTwo(at)
    const wallet = { money: false }
    const sg = shipglobal(wallet)
    await refusal(book(at, sg.provider, { fulfillmentOrderId: two }))
    // Shipped together after all: the second parcel is folded into the first.
    await owner
      .update(fulfillmentOrder)
      .set({ status: 'cancelled' })
      .where(eq(fulfillmentOrder.id, two))
    await owner
      .update(fulfillmentOrderLine)
      .set({ quantity: 2 })
      .where(eq(fulfillmentOrderLine.fulfillmentOrderId, one))
    wallet.money = true
    const row = await book(at, sg.provider, { fulfillmentOrderId: one })
    expect(row.waybill).toBe('SG32607086295271')
    expect(sg.orders[0]).toMatchObject({ cancelled: true, paid: false })
  })
})

describe('the order is cancelled while ShipGlobal holds it', () => {
  const cancelHere = (at: At) =>
    owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, at.orderId))
  const takeBack = (at: At, provider: ShipglobalProvider) =>
    withStore(app, at.storeId, (tx) => cancelSavedOrders({ storeId: at.storeId, tx }, [provider]))

  it('is never paid for, and is taken back once', async () => {
    const at = await seedOrder()
    const wallet = { money: false }
    const sg = shipglobal(wallet)
    await refusal(book(at, sg.provider))
    await cancelHere(at)
    wallet.money = true
    await expect(book(at, sg.provider)).rejects.toThrow(/order is cancelled/)
    expect(count(sg.calls, 'getLabel')).toBe(1)

    expect(await takeBack(at, sg.provider)).toEqual({ cancelled: 1, left: 0 })
    expect(sg.orders[0]?.cancelled).toBe(true)
    expect(await waiting()).toHaveLength(0)
    expect((await owner.select().from(orderNote)).at(-1)?.body).toMatch(/cancelled there too/)
    expect(await takeBack(at, sg.provider)).toEqual({ cancelled: 0, left: 0 })
  })

  it('leaves one paid on ShipGlobal and says so once', async () => {
    const at = await seedOrder()
    const sg = shipglobal({ money: false })
    await refusal(book(at, sg.provider))
    Object.assign(sg.orders[0] ?? {}, { paid: true })
    await cancelHere(at)
    expect(await takeBack(at, sg.provider)).toEqual({ cancelled: 0, left: 1 })
    expect(await takeBack(at, sg.provider)).toEqual({ cancelled: 0, left: 0 })
    expect(count(sg.calls, 'cancelRefundOrder')).toBe(0)
  })
})

it('hands other couriers nothing new', async () => {
  const at = await seedOrder()
  let keys: string[] = []
  const fake = Object.assign(new FakeShippingProvider(), {
    createShipment: async (input: object) => {
      keys = Object.keys(input)
      return { waybill: 'F1', providerRef: 'F1' }
    },
  })
  await withStore(app, at.storeId, (tx) =>
    createShipmentForOrder({ storeId: at.storeId, tx }, fake, at.orderId),
  )
  expect(keys).not.toContain('saveOrder')
})
