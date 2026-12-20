/** SOURCE OF TRUTH: exchange tests — off means nothing changes, hold and release, two people racing for the last one, the free-exchange limit, the sold-out offer, the free linked order that is not a sale */
import { createDb, order, orderReplacement, outboxEvent, returnRequest } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { orderPointsBase } from '../loyalty/order-base'
import { placeOrder, seedSwapShop, stockOf, storeRunner } from './aftercare.fixture'
import {
  answerOffer,
  exchangeState,
  holdLonger,
  offerInstead,
  requestExchange,
  settleFee,
} from './exchange'
import { releaseExpiredExchangeHolds } from './exchange-hold'
import { sendNewItem } from './replacement-order'
import { exchangeReturn, refundReturn } from './resolve'
import { approveReturn, getReturn, receiveReturn, rejectReturn } from './service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const inStore = storeRunner(app)
const ON = { exchanges: true }

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

type Shop = Awaited<ReturnType<typeof seedSwapShop>>
const ask = (s: Shop, over: Partial<Parameters<typeof requestExchange>[1]> = {}) =>
  inStore(s.storeId, (ctx) =>
    requestExchange(ctx, {
      orderId: s.orderId,
      orderLineId: s.lineId,
      quantity: 1,
      variantId: s.variants.XL,
      wantedPickup: 'courier',
      customerId: s.customerId,
      ...over,
    }),
  )
const receive = (s: Shop, id: string, restock = true) =>
  inStore(s.storeId, (ctx) =>
    receiveReturn(ctx, id, { condition: restock ? 'good' : 'damaged', restock }),
  )

describe('exchange requests', () => {
  it('is off by default: nothing to swap and a request is refused', async () => {
    const s = await seedSwapShop(owner, app)
    const state = await inStore(s.storeId, (ctx) => exchangeState(ctx, s.orderId))
    expect(state).toMatchObject({ open: false, why: 'disabled', lines: [], feePaise: 0 })
    await expect(ask(s)).rejects.toThrow('does not take exchanges online')
  })

  it('offers same-price sizes, marks the sold-out ones and the one they have', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const state = await inStore(s.storeId, (ctx) => exchangeState(ctx, s.orderId))
    expect(state?.lines[0]?.options).toEqual(['Size'])
    expect(state?.lines[0]?.variants.map((v) => [v.values[0], v.soldOut, v.current])).toEqual([
      ['L', false, true],
      ['XL', false, false],
      ['M', true, false],
    ])
  })

  it('closes after its own number of days', async () => {
    const s = await seedSwapShop(owner, app, { ...ON, exchange: { windowDays: 3 } })
    const in4 = new Date(Date.now() + 4 * 86_400_000)
    expect(await inStore(s.storeId, (ctx) => exchangeState(ctx, s.orderId, in4))).toMatchObject({
      why: 'window_closed',
    })
  })

  it('refuses another customer and another store', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const other = await seedSwapShop(owner, app, ON)
    await expect(ask(s, { customerId: other.customerId })).rejects.toThrow('Order not found')
    await expect(
      inStore(other.storeId, (ctx) =>
        requestExchange(ctx, {
          orderId: s.orderId,
          orderLineId: s.lineId,
          quantity: 1,
          variantId: s.variants.XL,
          wantedPickup: 'courier',
          customerId: s.customerId,
        }),
      ),
    ).rejects.toThrow('Order not found')
  })

  it('promises the last one once when two people ask at the same moment', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const second = { ...s, ...(await placeOrder(owner, s)) }
    const results = await Promise.allSettled([ask(s), ask(second)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(lost.reason).toMatchObject({ code: 'EXCHANGE_SOLD_OUT', variantTitle: 'XL' })
  })

  it('gives one free exchange per order, then the fee, and blocks the new item until it is settled', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const first = await ask(s)
    expect(first.feePaise).toBe(0)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, first.id))
    await receive(s, first.id)
    const sent = await inStore(s.storeId, (ctx) => sendNewItem(ctx, first.id, 'staff'))
    // The new order arrives; swapping it again is the same order's second exchange.
    await owner.update(order).set({ deliveredAt: new Date() }).where(eq(order.id, sent.orderId))
    await owner.execute(
      sql`update order_line set fulfilled_quantity = quantity where order_id = ${sent.orderId}`,
    )
    const state = await inStore(s.storeId, (ctx) => exchangeState(ctx, sent.orderId))
    expect(state?.feePaise).toBe(9900)
    const again = await ask(s, {
      orderId: sent.orderId,
      orderLineId: state?.lines[0]?.lineId as string,
      variantId: s.variants.L,
    })
    expect(again.feePaise).toBe(9900)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, again.id))
    await receive(s, again.id)
    await expect(inStore(s.storeId, (ctx) => sendNewItem(ctx, again.id, 'staff'))).rejects.toThrow(
      'has not paid the fee',
    )
    await inStore(s.storeId, (ctx) => settleFee(ctx, again.id, 'waived'))
    const second = await inStore(s.storeId, (ctx) => sendNewItem(ctx, again.id, 'staff'))
    expect(second.created).toBe(true)
  })
})

describe('the held item', () => {
  it('is held on approval, and only once', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await ask(s)
    expect(await stockOf(owner, s.variants.XL)).toEqual({ onHand: 1, reserved: 0 })
    const row = await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    expect(await stockOf(owner, s.variants.XL)).toEqual({ onHand: 1, reserved: 1 })
    const days = ((row?.heldUntil?.getTime() ?? 0) - Date.now()) / 86_400_000
    expect(Math.round(days)).toBe(7)
    await inStore(s.storeId, (ctx) => holdLonger(ctx, r.id))
    expect((await stockOf(owner, s.variants.XL)).reserved).toBe(1)
  })

  it('goes back on sale when declined', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await ask(s)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    await inStore(s.storeId, (ctx) => rejectReturn(ctx, r.id, 'Worn'))
    expect((await stockOf(owner, s.variants.XL)).reserved).toBe(0)
  })

  it('goes back on sale when its days are over, and a repeated sweep changes nothing', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await ask(s)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    const in8 = new Date(Date.now() + 8 * 86_400_000)
    const sweep = () => inStore(s.storeId, (ctx) => releaseExpiredExchangeHolds(ctx, in8))
    expect([await sweep(), await sweep()]).toEqual([1, 0])
    expect((await stockOf(owner, s.variants.XL)).reserved).toBe(0)
    // Still approved, and staff can hold it again.
    await inStore(s.storeId, (ctx) => holdLonger(ctx, r.id))
    expect((await stockOf(owner, s.variants.XL)).reserved).toBe(1)
  })

  it('goes back on sale when the customer gets money back instead', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await ask(s)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    await receive(s, r.id)
    await inStore(s.storeId, (ctx) =>
      refundReturn(ctx, r.id, {
        amountPaise: 100000,
        providerFor: async () => null,
        method: 'upi',
      }),
    )
    expect((await stockOf(owner, s.variants.XL)).reserved).toBe(0)
  })
})

describe('the wanted size sold out before approval', () => {
  async function soldOutRequest() {
    const s = await seedSwapShop(owner, app, ON)
    const r = await ask(s)
    await owner.execute(
      sql`update inventory_level set on_hand = 0 where variant_id = ${s.variants.XL}`,
    )
    await owner.execute(
      sql`update inventory_level set on_hand = 2 where variant_id = ${s.variants.M}`,
    )
    return { s, r }
  }

  it('can not be approved as asked', async () => {
    const { s, r } = await soldOutRequest()
    await expect(inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))).rejects.toThrow('sold out')
    expect((await inStore(s.storeId, (ctx) => getReturn(ctx, r.id)))?.status).toBe('requested')
  })

  it('holds the offered size at once; yes approves it, no gives it back', async () => {
    const { s, r } = await soldOutRequest()
    const offer = () =>
      inStore(s.storeId, (ctx) =>
        offerInstead(ctx, r.id, { choice: 'variant', variantId: s.variants.M }),
      )
    await offer()
    expect((await stockOf(owner, s.variants.M)).reserved).toBe(1)
    await inStore(s.storeId, (ctx) => answerOffer(ctx, r.id, { yes: false }))
    expect((await stockOf(owner, s.variants.M)).reserved).toBe(0)
    await offer()
    const row = await inStore(s.storeId, (ctx) =>
      answerOffer(ctx, r.id, { yes: true, customerId: s.customerId }),
    )
    expect(row).toMatchObject({ status: 'approved', preferredResolution: 'exchange' })
    expect((await stockOf(owner, s.variants.M)).reserved).toBe(1)
    await expect(
      inStore(s.storeId, (ctx) => answerOffer(ctx, r.id, { yes: true })),
    ).rejects.toThrow('already answered')
  })

  it('lets only the customer whose order it is answer', async () => {
    const { s, r } = await soldOutRequest()
    await inStore(s.storeId, (ctx) => offerInstead(ctx, r.id, { choice: 'refund' }))
    await expect(
      inStore(s.storeId, (ctx) => answerOffer(ctx, r.id, { yes: true, customerId: r.id })),
    ).rejects.toThrow('not found')
    const row = await inStore(s.storeId, (ctx) =>
      answerOffer(ctx, r.id, { yes: true, customerId: s.customerId }),
    )
    expect(row).toMatchObject({ preferredResolution: 'refund', feePaise: null })
  })
})

describe('sending the new item', () => {
  async function arrived() {
    const s = await seedSwapShop(owner, app, ON)
    const r = await ask(s)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    return { s, r }
  }

  it('waits for the old item, then makes one free linked order', async () => {
    const { s, r } = await arrived()
    await expect(inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))).rejects.toThrow(
      'Mark the old item received first',
    )
    await receive(s, r.id)
    const [a, b] = await Promise.all([
      inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff')),
      inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff')),
    ])
    expect(a.orderId).toBe(b.orderId)
    expect([a.created, b.created].sort()).toEqual([false, true])
    const [made] = await owner.select().from(order).where(eq(order.id, a.orderId))
    expect(made).toMatchObject({ totalPaise: 0, carriedOverPaise: 0, status: 'open' })
    const [link] = await owner
      .select()
      .from(orderReplacement)
      .where(eq(orderReplacement.orderId, a.orderId))
    expect(link).toMatchObject({ replacesOrderId: s.orderId, itemState: 'received' })
    // Held once, by the order now: never twice.
    expect(await stockOf(owner, s.variants.XL)).toEqual({ onHand: 1, reserved: 1 })
    // The swapped item went back on the shelf.
    expect((await stockOf(owner, s.variants.L)).onHand).toBe(6)
    expect(await inStore(s.storeId, (ctx) => getReturn(ctx, r.id))).toMatchObject({
      status: 'resolved',
      resolution: 'exchange',
      heldStock: null,
    })
  })

  it('is not a sale: no paid or placed event, no points, and the old sale keeps its own', async () => {
    const { s, r } = await arrived()
    await receive(s, r.id)
    const { orderId } = await inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))
    const events = await owner
      .select({ type: outboxEvent.type })
      .from(outboxEvent)
      .where(sql`${outboxEvent.payload}->>'orderId' = ${orderId}`)
    expect(events.map((e) => e.type)).not.toContain('order.paid')
    expect(events.map((e) => e.type)).toContain('return.exchanged')
    const base = (id: string) => inStore(s.storeId, (ctx) => orderPointsBase(ctx, id))
    expect((await base(orderId))?.earns).toBe(false)
    expect(await base(s.orderId)).toMatchObject({ earns: true, basePaise: 100000 })
  })

  it('can go out again when its order was cancelled', async () => {
    const { s, r } = await arrived()
    await receive(s, r.id)
    const first = await inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, first.orderId))
    await owner.execute(
      sql`update inventory_level set reserved = 0 where variant_id = ${s.variants.XL}`,
    )
    const second = await inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))
    expect(second.created).toBe(true)
    expect(second.orderId).not.toBe(first.orderId)
  })

  it('can go first when the rules say so, and receiving the old one then settles it', async () => {
    const s = await seedSwapShop(owner, app, { ...ON, exchange: { sendWhen: 'straight_away' } })
    const r = await ask(s)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    const { orderId } = await inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))
    const link = async () =>
      (await owner.select().from(orderReplacement).where(eq(orderReplacement.orderId, orderId)))[0]
        ?.itemState
    expect(await link()).toBe('waiting')
    await receive(s, r.id)
    expect(await link()).toBe('received')
    const [row] = await owner.select().from(returnRequest).where(eq(returnRequest.id, r.id))
    expect(row).toMatchObject({ status: 'resolved', resolution: 'exchange' })
  })

  it('does not take the old draft path', async () => {
    const { s, r } = await arrived()
    await receive(s, r.id)
    await expect(inStore(s.storeId, (ctx) => exchangeReturn(ctx, r.id))).rejects.toThrow(
      'Send the new item',
    )
  })
})
