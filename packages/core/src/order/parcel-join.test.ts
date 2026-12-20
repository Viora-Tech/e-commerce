/** SOURCE OF TRUTH: "Ship together" tests — WHAT: an order's parcels joined into one, every refusal, the race with a booking, money shares, GST drafts, and the joined parcel booked with the fake courier / WHY: a join must never lose or double a unit, a label or rupees to collect */
import {
  address,
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  inventoryLevel,
  location,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider } from '@commerce/shipping'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { builtInShippingRegistry } from '../shipping/settings'
import { createShipmentForOrder } from '../shipping/shipments'
import type { OrderGst } from '../tax/gst'
import { joinableParcelIds, joinFulfillmentOrders } from './parcel-join'
import { orderPartShipping } from './parcel-progress'
import { orderParcelsView } from './parcel-view'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const one = <T>(rows: T[]): T => {
  const [row] = rows
  if (!row) throw new Error('seed')
  return row
}

/**
 * Order #7 like the live #2593: parcel 1 holds a mouse (open), parcel 2 a pad and two skates on
 * pre-order (`on_hold`), all at Sonipat and all on the shelf now. Cash on delivery, ₹4,000 of
 * goods less ₹300 off plus ₹50 shipping.
 */
async function seed() {
  const s = one(
    await owner
      .insert(store)
      .values({
        slug: 'w',
        name: 'Waimers',
        shipping: {
          enabled: ['fake'],
          policy: {
            originPincode: '131028',
            warehouse: {
              name: 'Waimers HQ',
              line1: 'Plot 4',
              city: 'Sonipat',
              state: 'HR',
              phone: '9',
            },
          },
        },
      })
      .returning(),
  )
  const a = one(
    await owner
      .insert(address)
      .values({
        storeId: s.id,
        name: 'Asha',
        line1: '12 MG Road',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560001',
        phone: '9999999999',
      })
      .returning(),
  )
  const places = await owner
    .insert(location)
    .values([
      { storeId: s.id, name: 'Sonipat', isDefault: true, fulfilsOnlineOrders: true },
      { storeId: s.id, name: 'Delhi' },
    ])
    .returning()
  const [home, delhi] = places
  if (!home || !delhi) throw new Error('seed')
  const o = one(
    await owner
      .insert(order)
      .values({
        storeId: s.id,
        number: 7,
        status: 'open',
        subtotalPaise: 400000,
        discountPaise: 30000,
        shippingPaise: 5000,
        totalPaise: 375000,
        paymentMethod: 'cod',
        email: 'asha@example.com',
        shippingAddressId: a.id,
      })
      .returning(),
  )
  const item = async (title: string, quantity: number, unitPricePaise: number, onHand: number) => {
    const p = one(
      await owner
        .insert(product)
        .values({ storeId: s.id, handle: title, title, status: 'active' })
        .returning(),
    )
    const v = one(
      await owner
        .insert(variant)
        .values({ storeId: s.id, productId: p.id, title: 'Default', pricePaise: unitPricePaise })
        .returning(),
    )
    await owner.insert(inventoryLevel).values({
      storeId: s.id,
      variantId: v.id,
      locationId: home.id,
      onHand,
      reserved: quantity,
    })
    const line = one(
      await owner
        .insert(orderLine)
        .values({
          storeId: s.id,
          orderId: o.id,
          variantId: v.id,
          title,
          variantTitle: 'Default',
          quantity,
          unitPricePaise,
        })
        .returning(),
    )
    return { variantId: v.id, lineId: line.id }
  }
  const mouse = await item('mouse', 1, 200000, 1)
  const pad = await item('pad', 1, 100000, 1)
  const skates = await item('skates', 2, 50000, 2)

  const parcel = async (
    position: number,
    status: 'open' | 'on_hold',
    lines: { lineId: string; quantity: number }[],
  ) => {
    const fo = one(
      await owner
        .insert(fulfillmentOrder)
        .values({ storeId: s.id, orderId: o.id, locationId: home.id, position, status })
        .returning(),
    )
    await owner.insert(fulfillmentOrderLine).values(
      lines.map((l) => ({
        storeId: s.id,
        fulfillmentOrderId: fo.id,
        orderLineId: l.lineId,
        quantity: l.quantity,
      })),
    )
    return fo.id
  }
  const first = await parcel(1, 'open', [{ lineId: mouse.lineId, quantity: 1 }])
  const second = await parcel(2, 'on_hold', [
    { lineId: pad.lineId, quantity: 1 },
    { lineId: skates.lineId, quantity: 2 },
  ])
  return { storeId: s.id, orderId: o.id, home, delhi, mouse, pad, skates, first, second, parcel }
}

type Seeded = Awaited<ReturnType<typeof seed>>

const inStore = <T>(t: Seeded, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, t.storeId, (tx) => fn({ tx, storeId: t.storeId }))

const join = (t: Seeded, ids = [t.first, t.second]) =>
  inStore(t, (ctx) => joinFulfillmentOrders(ctx, t.orderId, ids, { author: 'staff@example.com' }))
const offered = (t: Seeded) => inStore(t, (ctx) => joinableParcelIds(ctx.tx, t.orderId))

async function parcelRow(id: string) {
  return one(await owner.select().from(fulfillmentOrder).where(eq(fulfillmentOrder.id, id)))
}
async function unitsIn(id: string) {
  const rows = await owner
    .select()
    .from(fulfillmentOrderLine)
    .where(eq(fulfillmentOrderLine.fulfillmentOrderId, id))
  return Object.fromEntries(rows.map((r) => [r.orderLineId, r.quantity]))
}
const setStock = (t: Seeded, variantId: string, onHand: number) =>
  owner
    .update(inventoryLevel)
    .set({ onHand })
    .where(and(eq(inventoryLevel.variantId, variantId), eq(inventoryLevel.locationId, t.home.id)))

/** The fake courier, recording what it was asked to carry. */
function courier(waybill = 'WB1') {
  const asked: { codAmountPaise: number; lines: { title: string; quantity: number }[] }[] = []
  const provider = Object.assign(new FakeShippingProvider(), {
    createShipment: async (input: (typeof asked)[number]) => {
      asked.push(input)
      return { waybill: `${waybill}${asked.length}`, labelUrl: 'https://l' }
    },
  })
  return { provider, asked }
}

const gst = (amountPaise: number, taxPaise: number): OrderGst => ({
  taxPaise,
  cgstPaise: 0,
  sgstPaise: 0,
  igstPaise: taxPaise,
  ratePercent: 18,
  interState: true,
  byRate: [
    {
      ratePercent: 18,
      amountPaise,
      taxablePaise: amountPaise - taxPaise,
      taxPaise,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: taxPaise,
    },
  ],
})

const insertInvoice = (
  t: Seeded,
  parcelId: string,
  status: 'draft' | 'issued',
  number: string | null = null,
) =>
  owner.execute(sql`
    insert into invoice (id, store_id, order_id, fulfillment_order_id, kind, status, number,
      snapshot, buyer_name, place_of_supply, taxable_paise, cgst_paise, sgst_paise, igst_paise,
      total_paise)
    values (gen_random_uuid(), ${t.storeId}, ${t.orderId}, ${parcelId}, 'tax_invoice', ${status},
      ${number}, '{}', 'Asha', '29', 0, 0, 0, 0, 0)`)

describe('Ship together', () => {
  it('moves every item into the first parcel, opens it and hides the emptied one', async () => {
    const t = await seed()
    await owner
      .update(fulfillmentOrder)
      .set({ deliveryEstimate: { earliest: '2026-12-20', latest: '2026-12-22' } })
      .where(eq(fulfillmentOrder.id, t.first))
    await owner
      .update(fulfillmentOrder)
      .set({ deliveryEstimate: { earliest: '2026-12-24', latest: '2026-12-26' } })
      .where(eq(fulfillmentOrder.id, t.second))
    expect(await offered(t)).toEqual([t.first, t.second])

    expect(await join(t)).toEqual({ parcelId: t.first })
    expect(await unitsIn(t.first)).toEqual({
      [t.mouse.lineId]: 1,
      [t.pad.lineId]: 1,
      [t.skates.lineId]: 2,
    })
    expect(await unitsIn(t.second)).toEqual({})
    expect(await parcelRow(t.first)).toMatchObject({
      status: 'open',
      position: 1,
      totalPaise: null,
      deliveryEstimate: { earliest: '2026-12-24', latest: '2026-12-26' },
    })
    expect((await parcelRow(t.second)).status).toBe('cancelled')

    // No stock moved, the customer is told nothing, the timeline says who did it.
    const levels = await owner.select().from(inventoryLevel)
    expect(levels.map((l) => [l.onHand, l.reserved]).sort()).toEqual([
      [1, 1],
      [1, 1],
      [2, 2],
    ])
    expect(await owner.select().from(outboxEvent)).toEqual([])
    const [note] = await owner.select().from(orderNote)
    expect(note?.body).toBe(
      'Ships together: 2 parcels joined into one with 4 items, for one label.',
    )
    expect(note?.author).toBe('staff@example.com')

    // The order page reads an order in one parcel again.
    const view = await inStore(t, (ctx) => orderParcelsView(ctx.tx, t.orderId))
    expect(view.map((p) => p.id)).toEqual([t.first])
    const parts = await inStore(t, (ctx) =>
      orderPartShipping(ctx.tx, t.orderId, view, builtInShippingRegistry()),
    )
    expect(parts).toBeNull()
  })

  it('makes one row of units of the same order line', async () => {
    const t = await seed()
    const third = await t.parcel(3, 'open', [{ lineId: t.mouse.lineId, quantity: 2 }])
    await setStock(t, t.mouse.variantId, 3)
    await join(t, [t.first, third])
    expect(await unitsIn(t.first)).toEqual({ [t.mouse.lineId]: 3 })
    expect((await parcelRow(t.second)).status).toBe('on_hold')
  })

  it('books once: one label with every item, the whole amount to collect, stock out once', async () => {
    const t = await seed()
    await join(t)
    const { provider, asked } = courier()
    const row = await inStore(t, (ctx) =>
      createShipmentForOrder(ctx, provider, t.orderId, { fulfillmentOrderId: t.first }),
    )
    expect(row).toMatchObject({ fulfillmentOrderId: t.first, codAmountPaise: 375000 })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.lines.map((l) => [l.title, l.quantity]).sort()).toEqual([
      ['mouse', 1],
      ['pad', 1],
      ['skates', 2],
    ])
    const levels = await owner.select().from(inventoryLevel)
    expect(levels.every((l) => l.onHand === 0 && l.reserved === 0)).toBe(true)
    const [o] = await owner.select().from(order).where(eq(order.id, t.orderId))
    expect(o?.fulfillmentStatus).toBe('fulfilled')
    expect((await parcelRow(t.first)).status).toBe('fulfilled')
  })
})

describe('Ship together is refused, and not offered', () => {
  const cases: [string, (t: Seeded) => Promise<unknown>, RegExp][] = [
    ['a pre-order item has not arrived', (t) => setStock(t, t.pad.variantId, 0), /not arrived/],
    ['only some units arrived', (t) => setStock(t, t.skates.variantId, 1), /not arrived/],
    [
      'a parcel is held by staff',
      (t) =>
        owner
          .update(fulfillmentOrder)
          .set({ heldAt: new Date() })
          .where(eq(fulfillmentOrder.id, t.second)),
      /on hold/,
    ],
    [
      'a parcel waits for a stock transfer',
      (t) =>
        owner
          .update(fulfillmentOrder)
          .set({ needsTransfer: true })
          .where(eq(fulfillmentOrder.id, t.second)),
      /stock to be moved/,
    ],
    [
      'a parcel has a label',
      (t) =>
        owner.insert(shipment).values({
          storeId: t.storeId,
          orderId: t.orderId,
          fulfillmentOrderId: t.first,
          provider: 'fake',
          waybill: 'L1',
        }),
      /has a label/,
    ],
    [
      'a label covers the whole order',
      (t) =>
        owner
          .insert(shipment)
          .values({ storeId: t.storeId, orderId: t.orderId, provider: 'fake', waybill: 'L1' }),
      /has a label/,
    ],
    [
      'something in a parcel is packed',
      (t) =>
        owner
          .update(fulfillmentOrderLine)
          .set({ fulfilledQuantity: 1 })
          .where(eq(fulfillmentOrderLine.orderLineId, t.skates.lineId)),
      /already packed/,
    ],
    [
      'the parcels leave from two places',
      (t) =>
        owner
          .update(fulfillmentOrder)
          .set({ locationId: t.delhi.id })
          .where(eq(fulfillmentOrder.id, t.second)),
      /different places/,
    ],
    [
      'a parcel has an issued GST invoice',
      (t) => insertInvoice(t, t.second, 'issued', 'INV-1'),
      /GST invoice/,
    ],
  ]
  it.each(cases)('when %s', async (_why, change, message) => {
    const t = await seed()
    await change(t)
    expect(await offered(t)).toBeNull()
    await expect(join(t)).rejects.toThrow(message)
    expect(await unitsIn(t.first)).toEqual({ [t.mouse.lineId]: 1 })
    expect(await owner.select().from(orderNote)).toEqual([])
  })

  it('when two parcels want the same single unit', async () => {
    const t = await seed()
    const third = await t.parcel(3, 'open', [{ lineId: t.mouse.lineId, quantity: 1 }])
    // One mouse on the shelf, one in each parcel: each alone "can ship now", together not.
    await expect(join(t, [t.first, third])).rejects.toThrow(/not arrived/)
    expect(await offered(t)).toEqual([t.first, t.second])
  })

  it('when the order is cancelled, imported, or another store’s', async () => {
    const t = await seed()
    await owner.update(order).set({ importedFrom: 'shopify' }).where(eq(order.id, t.orderId))
    await expect(join(t)).rejects.toThrow(/cannot be shipped/)
    await owner
      .update(order)
      .set({ importedFrom: null, status: 'cancelled' })
      .where(eq(order.id, t.orderId))
    await expect(join(t)).rejects.toThrow(/cannot be shipped/)
    const other = one(await owner.insert(store).values({ slug: 'x', name: 'X' }).returning())
    await expect(
      withStore(app, other.id, (tx) =>
        joinFulfillmentOrders({ tx, storeId: other.id }, t.orderId, [t.first, t.second]),
      ),
    ).rejects.toThrow(/no longer exists/)
  })
})

describe('Ship together at the same moment as something else', () => {
  it('a double click joins once', async () => {
    const t = await seed()
    const results = await Promise.allSettled([join(t), join(t), join(t)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await unitsIn(t.first)).toEqual({
      [t.mouse.lineId]: 1,
      [t.pad.lineId]: 1,
      [t.skates.lineId]: 2,
    })
    expect(await owner.select().from(orderNote)).toHaveLength(1)
  })

  it.each([1, 2, 3, 4])('a booking wins or the join does, never both halves (%i)', async (n) => {
    const t = await seed()
    const { provider, asked } = courier('RACE')
    // Booking either parcel against the join, started in either order.
    const target = n % 2 ? t.first : t.second
    const book = () =>
      inStore(t, (ctx) =>
        createShipmentForOrder(ctx, provider, t.orderId, { fulfillmentOrderId: target }),
      )
    const run = n < 3 ? [join(t), book()] : [book(), join(t)]
    await Promise.allSettled(run)

    const lines = await owner.select().from(fulfillmentOrderLine)
    const total = (id: string) =>
      lines.filter((l) => l.orderLineId === id).reduce((sum, l) => sum + l.quantity, 0)
    expect([total(t.mouse.lineId), total(t.pad.lineId), total(t.skates.lineId)]).toEqual([1, 1, 2])
    // A label carries exactly the units packed in its parcel, and each item is on at most one.
    const labels = await owner.select().from(shipment)
    expect(labels.length).toBe(asked.length)
    expect(labels.length).toBeLessThanOrEqual(1)
    const carried = asked.flatMap((a) => a.lines).reduce((sum, l) => sum + l.quantity, 0)
    expect(lines.reduce((sum, l) => sum + l.fulfilledQuantity, 0)).toBe(carried)
    for (const label of labels) {
      const inParcel = lines.filter((l) => l.fulfillmentOrderId === label.fulfillmentOrderId)
      expect(inParcel.every((l) => l.fulfilledQuantity === l.quantity)).toBe(true)
    }
  })
})

describe('money and papers of the joined parcel', () => {
  const share = (total: number, discount: number, shipping: number, tax: number) => ({
    subtotalPaise: total + discount - shipping,
    discountPaise: discount,
    adjustmentPaise: 0,
    shippingPaise: shipping,
    totalPaise: total,
    taxPaise: tax,
    taxBreakdown: gst(total, tax),
  })
  const setShare = (id: string, values: ReturnType<typeof share>) =>
    owner.update(fulfillmentOrder).set(values).where(eq(fulfillmentOrder.id, id))

  it('drops the shares when it is the whole order, so the order’s totals apply', async () => {
    const t = await seed()
    await setShare(t.first, share(187500, 15000, 2500, 28602))
    await setShare(t.second, share(187500, 15000, 2500, 28602))
    await join(t)
    for (const id of [t.first, t.second]) {
      expect(await parcelRow(id)).toMatchObject({ totalPaise: null, taxBreakdown: null })
    }
  })

  it('adds the shares up beside another parcel, so COD keeps the discount and shipping', async () => {
    const t = await seed()
    // The skates are a third parcel still on their way.
    const third = await t.parcel(3, 'on_hold', [{ lineId: t.skates.lineId, quantity: 2 }])
    await owner
      .delete(fulfillmentOrderLine)
      .where(
        and(
          eq(fulfillmentOrderLine.fulfillmentOrderId, t.second),
          eq(fulfillmentOrderLine.orderLineId, t.skates.lineId),
        ),
      )
    await setStock(t, t.skates.variantId, 0)
    await setShare(t.first, share(187500, 15000, 2500, 28602))
    await setShare(t.second, share(93750, 7500, 1250, 14301))
    await setShare(third, share(93750, 7500, 1250, 14301))
    expect(await offered(t)).toEqual([t.first, t.second])
    await join(t)
    const kept = await parcelRow(t.first)
    expect(kept).toMatchObject({
      subtotalPaise: 300000,
      discountPaise: 22500,
      shippingPaise: 3750,
      totalPaise: 281250,
      taxPaise: 42903,
    })
    expect((kept.taxBreakdown as OrderGst).byRate).toHaveLength(1)
    const { provider } = courier()
    const row = await inStore(t, (ctx) =>
      createShipmentForOrder(ctx, provider, t.orderId, { fulfillmentOrderId: t.first }),
    )
    expect(row.codAmountPaise).toBe(281250)
    expect((await parcelRow(third)).status).toBe('on_hold')
  })

  it('keeps one queued GST invoice, on the joined parcel', async () => {
    const t = await seed()
    await insertInvoice(t, t.first, 'draft')
    await insertInvoice(t, t.second, 'draft')
    await join(t)
    const rows = await owner.execute(sql`select fulfillment_order_id, status from invoice`)
    expect([...rows]).toEqual([{ fulfillment_order_id: t.first, status: 'draft' }])
  })

  it('moves the only queued invoice along with the items', async () => {
    const t = await seed()
    await insertInvoice(t, t.second, 'draft')
    await join(t)
    const rows = await owner.execute(sql`select fulfillment_order_id from invoice`)
    expect([...rows]).toEqual([{ fulfillment_order_id: t.first }])
  })

  it('a cancelled label does not stop it, and goes along to the joined parcel', async () => {
    const t = await seed()
    await owner.insert(shipment).values({
      storeId: t.storeId,
      orderId: t.orderId,
      fulfillmentOrderId: t.second,
      provider: 'fake',
      waybill: 'OLD',
      status: 'cancelled',
    })
    await join(t)
    const [old] = await owner.select().from(shipment)
    expect(old?.fulfillmentOrderId).toBe(t.first)
  })
})

describe('the courier saved at checkout for each parcel', () => {
  const route = (serviceId: string, label: string) => ({
    key: `fake:${serviceId}`,
    providerId: 'fake',
    channel: 'direct' as const,
    carrier: 'Fake',
    serviceId,
    serviceLabel: label,
  })
  const saveRoutes = async (
    t: Seeded,
    first: ReturnType<typeof route>,
    second: ReturnType<typeof route>,
  ) => {
    const entry = { markupPaise: 0, promisedEarliest: null, promisedLatest: null }
    const plain = { ...entry, route: first, insured: false, insurancePaise: null }
    await owner
      .update(order)
      .set({
        shipping: {
          rateId: 'opt',
          rateName: 'Standard',
          zoneId: '',
          zoneName: '',
          listPricePaise: 5000,
          pricePaise: 5000,
          codSurchargePaise: null,
          minTransitDays: null,
          maxTransitDays: null,
          delivery: {
            optionId: 'opt',
            optionName: 'Standard',
            pickedBy: 'strategy',
            quoteSource: 'live',
            courierCostPaise: 6000,
            ...plain,
            parcels: [
              {
                ...plain,
                locationId: t.home.id,
                onHold: false,
                fulfillmentOrderId: t.first,
                courierCostPaise: 6000,
              },
              {
                ...entry,
                route: second,
                insured: true,
                insurancePaise: 2000,
                locationId: t.home.id,
                onHold: true,
                fulfillmentOrderId: t.second,
                courierCostPaise: 7000,
              },
            ],
          },
        },
      })
      .where(eq(order.id, t.orderId))
  }

  it('refuses, and does not offer, parcels given different couriers', async () => {
    const t = await seed()
    await saveRoutes(t, route('E', 'Express'), route('S', 'Surface'))
    expect(await offered(t)).toBeNull()
    await expect(join(t)).rejects.toThrow(/different couriers/)
  })

  it('books the shared courier, insured when one of them was', async () => {
    const t = await seed()
    await saveRoutes(t, route('S', 'Surface'), route('S', 'Surface'))
    expect(await offered(t)).toEqual([t.first, t.second])
    await join(t)
    const [o] = await owner.select().from(order).where(eq(order.id, t.orderId))
    expect(o?.shipping?.delivery?.parcels).toEqual([
      expect.objectContaining({
        fulfillmentOrderId: t.first,
        onHold: false,
        insured: true,
        courierCostPaise: 13000,
      }),
    ])
    const { provider } = courier()
    const row = await inStore(t, (ctx) =>
      createShipmentForOrder(ctx, provider, t.orderId, {
        fulfillmentOrderId: t.first,
        serviceId: 'S',
      }),
    )
    expect(row.insured).toBe(true)
  })
})
