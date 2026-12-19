import {
  createDb,
  fulfillmentOrderLine,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { fulfilOrderLines } from '../order/fulfil'
import { undoPacked } from '../order/undo-packed'
import { TrackingNumberOnAnotherOrder } from '../order/waybill-owner'
import { AddTrackingRefused, addTrackingToParcel, untrackedParcels } from './add-tracking'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seedStore() {
  const [s] = await owner.insert(store).values({ slug: 'waimers', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Pad' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Default', pricePaise: 100000 })
    .returning()
  if (!v) throw new Error('seed')
  return { storeId: s.id, variantId: v.id }
}

/** A paid open order for 2 pads. */
async function seedOrder(storeId: string, variantId: string, number: number) {
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number,
      status: 'open',
      paymentStatus: 'paid',
      checkoutPaidAt: new Date(),
      subtotalPaise: 200000,
      totalPaise: 200000,
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(payment).values({
    storeId,
    orderId: o.id,
    provider: 'razorpay',
    providerRef: `ref_${o.id}`,
    status: 'captured',
    amountPaise: 200000,
  })
  const [line] = await owner
    .insert(orderLine)
    .values({
      storeId,
      orderId: o.id,
      variantId,
      title: 'Pad',
      quantity: 2,
      unitPricePaise: 100000,
    })
    .returning()
  if (!line) throw new Error('seed')
  return { orderId: o.id, lineId: line.id }
}

/** "Shipped yourself" with or without a tracking number: every unit packed. */
async function packAll(storeId: string, orderId: string, lineId: string, trackingNumber?: string) {
  await withStore(app, storeId, (tx) =>
    fulfilOrderLines(
      { tx, storeId },
      {
        orderId,
        lines: [{ lineId, quantity: 2 }],
        courier: 'Blue Dart',
        notifyCustomer: false,
        ...(trackingNumber ? { trackingNumber } : {}),
      },
    ),
  )
}

const add = (storeId: string, orderId: string, trackingNumber: string, notify = false) =>
  withStore(app, storeId, (tx) =>
    addTrackingToParcel(
      { tx, storeId },
      { orderId, courier: 'Blue Dart', trackingNumber, notifyCustomer: notify },
      'owner@waimers.in',
    ),
  )

describe('addTrackingToParcel', () => {
  it('adds a shipment to a parcel shipped without tracking, leaving quantities and dates alone', async () => {
    const { storeId, variantId } = await seedStore()
    const { orderId, lineId } = await seedOrder(storeId, variantId, 1)
    await packAll(storeId, orderId, lineId)
    const [before] = await owner.select().from(order).where(eq(order.id, orderId))
    const parcels = await withStore(app, storeId, (tx) => untrackedParcels(tx, orderId))
    expect(parcels).toHaveLength(1)

    const { shipmentId } = await add(storeId, orderId, 'AWB123')

    const [row] = await owner.select().from(shipment).where(eq(shipment.id, shipmentId))
    expect(row).toMatchObject({
      orderId,
      fulfillmentOrderId: parcels[0]?.id,
      provider: 'Blue Dart',
      waybill: 'AWB123',
      status: 'created',
    })
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.id, lineId))
    expect(line?.fulfilledQuantity).toBe(2)
    const units = await owner
      .select()
      .from(fulfillmentOrderLine)
      .where(eq(fulfillmentOrderLine.orderLineId, lineId))
    expect(units.reduce((n, u) => n + u.fulfilledQuantity, 0)).toBe(2)
    const [after] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(after?.fulfillmentStatus).toBe(before?.fulfillmentStatus)
    expect(after?.fulfilledAt?.getTime()).toBe(before?.fulfilledAt?.getTime())
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    expect(notes.map((n) => n.body)).toContain('Tracking added: Blue Dart, AWB AWB123.')
    expect(await withStore(app, storeId, (tx) => untrackedParcels(tx, orderId))).toEqual([])
  })

  it('queues the shipped message when asked and the shopper was never told', async () => {
    const { storeId, variantId } = await seedStore()
    const { orderId, lineId } = await seedOrder(storeId, variantId, 1)
    await packAll(storeId, orderId, lineId)
    await add(storeId, orderId, 'AWB123', true)
    const rows = await owner.select().from(outboxEvent)
    const mine = rows.filter((r) => (r.payload as { orderId?: string }).orderId === orderId)
    expect(mine.filter((r) => r.type === 'order.fulfilled')).toHaveLength(1)
    expect(
      mine.filter(
        (r) =>
          r.type === 'automation.order_update' &&
          (r.payload as { notificationTemplate?: string }).notificationTemplate === 'order_shipped',
      ),
    ).toHaveLength(1)
  })

  it('refuses a parcel that already has a live shipment', async () => {
    const { storeId, variantId } = await seedStore()
    const { orderId, lineId } = await seedOrder(storeId, variantId, 1)
    await packAll(storeId, orderId, lineId, 'AWB1')
    await expect(add(storeId, orderId, 'AWB2')).rejects.toBeInstanceOf(AddTrackingRefused)
  })

  it('reads the AWB from a link pasted as the number (order 2614)', async () => {
    const { storeId, variantId } = await seedStore()
    const { orderId, lineId } = await seedOrder(storeId, variantId, 1)
    await packAll(storeId, orderId, lineId)
    const link = 'https://app.rapidshyp.com/t/90775825781'
    const save = (trackingNumber: string) =>
      withStore(app, storeId, (tx) =>
        addTrackingToParcel({ tx, storeId }, { orderId, trackingNumber }),
      )
    await expect(save('https://app.rapidshyp.com/t/')).rejects.toThrow('Enter the tracking number')
    await save(link)
    const [row] = await owner.select().from(shipment).where(eq(shipment.orderId, orderId))
    expect(row).toMatchObject({
      waybill: '90775825781',
      trackingUrl: link,
      carrier: 'RapidShyp',
      provider: 'RapidShyp',
    })
  })

  it('refuses an order with nothing packed', async () => {
    const { storeId, variantId } = await seedStore()
    const { orderId } = await seedOrder(storeId, variantId, 1)
    await expect(add(storeId, orderId, 'AWB2')).rejects.toBeInstanceOf(AddTrackingRefused)
  })

  it("brings back this order's own cancelled shipment under the same number", async () => {
    const { storeId, variantId } = await seedStore()
    const { orderId, lineId } = await seedOrder(storeId, variantId, 1)
    await packAll(storeId, orderId, lineId, 'AWB1')
    await withStore(app, storeId, (tx) => undoPacked({ tx, storeId }, orderId))
    await packAll(storeId, orderId, lineId)
    await add(storeId, orderId, 'AWB1')
    const rows = await owner.select().from(shipment).where(eq(shipment.orderId, orderId))
    expect(rows.map((r) => r.status)).toEqual(['created'])
  })

  it("refuses another order's tracking number", async () => {
    const { storeId, variantId } = await seedStore()
    const first = await seedOrder(storeId, variantId, 1)
    const second = await seedOrder(storeId, variantId, 2)
    await packAll(storeId, first.orderId, first.lineId, 'AWB1')
    await packAll(storeId, second.orderId, second.lineId)
    await expect(add(storeId, second.orderId, 'AWB1')).rejects.toBeInstanceOf(
      TrackingNumberOnAnotherOrder,
    )
    const rows = await owner.select().from(shipment).where(eq(shipment.orderId, second.orderId))
    expect(rows).toHaveLength(0)
  })
})
