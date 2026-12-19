/** SOURCE OF TRUTH: tests for serials while packing — right unit, refusals, one sale under two packers, parcels, bundles, courier bookings, and units freed when an order is unpacked */
import { createDb, fulfillmentOrder, location, orderLine, product, shipment } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider } from '@commerce/shipping'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fulfilAllLines, fulfilOrderLines } from '../order/fulfil'
import { ensureFulfillmentOrders } from '../order/fulfillment-orders'
import { splitFulfillmentOrder } from '../order/parcel-split'
import { undoPacked } from '../order/undo-packed'
import { undoPackedLine } from '../order/undo-packed-line'
import { cancelShipment } from '../shipping/shipment-cancel'
import { createShipmentForOrder } from '../shipping/shipments'
import { bulkCreateShipments } from '../shipping/shipments-bulk'
import { serialsForParcel } from './pack'
import { checkPackScan, packingSerials } from './pack-check'
import { must, type SerialShop, seedSerialShop } from './serials.fixture'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const viewer = { customers: true }
let shop: SerialShop

beforeEach(async () => {
  await resetDb(owner)
  shop = await seedSerialShop(owner, app)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

type Order = Awaited<ReturnType<SerialShop['addOrder']>>
const line = (o: Order, i = 0) => must(o.lines[i])
const scans = (o: Order, ...serials: string[]) => ({
  lines: [{ lineId: line(o), serials }],
  by: 'packer@example.com',
})
const pack = (o: Order, quantity: number, ...serials: string[]) =>
  shop.run((ctx) =>
    fulfilOrderLines(ctx, {
      orderId: o.id,
      lines: [{ lineId: line(o), quantity }],
      serials: scans(o, ...serials),
    }),
  )
const packedOf = async (o: Order) =>
  must(
    (
      await owner
        .select()
        .from(orderLine)
        .where(eq(orderLine.id, line(o)))
    )[0],
  ).fulfilledQuantity

describe('packing by hand', () => {
  it('sells the scanned unit with the order, its line, parcel and date', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await pack(o, 1, 'hl-1')
    const unit = await shop.unit('HL-1')
    expect(unit).toMatchObject({ status: 'sold', orderId: o.id, orderLineId: line(o) })
    expect(unit.soldAt).not.toBeNull()
    expect(unit.fulfillmentOrderId).not.toBeNull()
    expect((await shop.unit('HL-2')).status).toBe('in_stock')
    expect(await shop.life('HL-1')).toEqual(['added', 'packed'])
    expect(await shop.onHand(shop.black)).toBe(9)
  })

  it('packs without a serial, and with the product’s switch off whatever is sent', async () => {
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await shop.run((ctx) =>
      fulfilOrderLines(ctx, { orderId: o.id, lines: [{ lineId: line(o), quantity: 1 }] }),
    )
    expect(await packedOf(o)).toBe(1)
    const pads = await shop.addOrder([{ variantId: shop.pad, quantity: 1 }])
    await pack(pads, 1, 'ANYTHING')
    expect(await packedOf(pads)).toBe(1)
  })

  it('refuses another product’s unit and says what was scanned and what is needed', async () => {
    await shop.add(shop.keyboard, 'W-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await expect(pack(o, 1, 'W-1')).rejects.toMatchObject({
      code: 'SERIAL_WRONG_PRODUCT',
      message: `You scanned Wooting 80HE (W-1). Order #${o.number} needs Hyperlight N / Black.`,
    })
    expect(await packedOf(o)).toBe(0)
    expect((await shop.unit('W-1')).status).toBe('in_stock')
  })

  it('refuses a unit that is sold, unknown, or more units than packed', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2', 'HL-3')
    const first = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await pack(first, 1, 'HL-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 2 }])
    await expect(pack(o, 1, 'HL-1')).rejects.toMatchObject({
      code: 'SERIAL_ALREADY_SOLD',
      message: `Serial HL-1 was already sold with order #${first.number}.`,
    })
    await expect(pack(o, 1, 'NEW-1')).rejects.toMatchObject({ code: 'SERIAL_UNKNOWN' })
    await expect(pack(o, 1, 'HL-2', 'HL-3')).rejects.toMatchObject({ code: 'SERIAL_TOO_MANY' })
    expect(await packedOf(o)).toBe(0)
    // The same unit again in the same order is refused too: one unit, one sale.
    await pack(o, 1, 'HL-2')
    await expect(pack(o, 1, 'HL-2')).rejects.toMatchObject({
      message: 'Serial HL-2 is already packed in this order.',
    })
    expect(await packedOf(o)).toBe(1)
  })

  it('refuses a line of another order', async () => {
    await shop.add(shop.black, 'HL-1')
    const a = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const b = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await expect(
      shop.run((ctx) =>
        fulfilOrderLines(ctx, {
          orderId: a.id,
          lines: [{ lineId: line(a), quantity: 1 }],
          serials: scans(b, 'HL-1'),
        }),
      ),
    ).rejects.toMatchObject({ code: 'SERIAL_LINE_NOT_FOUND' })
  })

  it('a bundle takes the serials of the items it is made from', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const o = await shop.addOrder([{ variantId: shop.twin, quantity: 1 }])
    const needs = await shop.run((ctx) => packingSerials(ctx, { orderId: o.id }, viewer))
    expect(needs?.items).toMatchObject([
      { name: 'Hyperlight N / Black', toScan: 2, partOf: 'Item', packed: [] },
    ])
    await pack(o, 1, 'HL-1', 'HL-2')
    expect((await shop.unit('HL-2')).orderLineId).toBe(line(o))
  })
})

describe('two people at once', () => {
  it('the same serial packed into three orders together is sold once', async () => {
    await shop.add(shop.black, 'HL-1')
    const orders = await Promise.all(
      [1, 2, 3].map(() => shop.addOrder([{ variantId: shop.black, quantity: 1 }])),
    )
    const done = await Promise.allSettled(orders.map((o) => pack(o, 1, 'HL-1')))
    const ok = done.flatMap((d, i) => (d.status === 'fulfilled' ? [must(orders[i])] : []))
    expect(ok).toHaveLength(1)
    for (const d of done) {
      if (d.status === 'rejected') expect(d.reason).toMatchObject({ code: 'SERIAL_ALREADY_SOLD' })
    }
    expect((await shop.unit('HL-1')).orderId).toBe(must(ok[0]).id)
    expect(await shop.life('HL-1')).toEqual(['added', 'packed'])
    // The refused orders packed nothing: one unit left the shelf.
    expect(await shop.onHand(shop.black)).toBe(9)
  })

  it('the same pack sent twice together leaves one sale', async () => {
    await shop.add(shop.black, 'HL-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 2 }])
    const done = await Promise.allSettled([pack(o, 1, 'HL-1'), pack(o, 1, 'HL-1')])
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1)
    expect(await packedOf(o)).toBe(1)
    expect(await shop.life('HL-1')).toEqual(['added', 'packed'])
  })
})

describe('scanning before packing', () => {
  const scan = (o: Order, serial: string, scanned: string[] = []) =>
    shop.run((ctx) =>
      checkPackScan(
        ctx,
        { orderId: o.id, serial, scanned: [{ lineId: line(o), serials: scanned }] },
        viewer,
      ),
    )

  it('answers each scan and says what the order still needs', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2', 'HL-3')
    await shop.add(shop.keyboard, 'W-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 2 }])
    expect(await scan(o, 'hl-1')).toMatchObject({
      result: 'ok',
      message: null,
      lineId: line(o),
      unit: { serial: 'HL-1', status: 'in_stock' },
      order: { number: o.number, customerName: 'Asha Verma', city: 'Bengaluru' },
      needs: ['Hyperlight N / Black'],
    })
    expect(await scan(o, 'HL-1', ['HL-1'])).toMatchObject({ result: 'scanned' })
    expect(await scan(o, 'HL-3', ['HL-1', 'HL-2'])).toMatchObject({ result: 'enough', needs: [] })
    expect(await scan(o, 'W-1')).toMatchObject({
      result: 'wrong_product',
      message: `You scanned Wooting 80HE. #${o.number} needs Hyperlight N / Black.`,
    })
    expect(await scan(o, 'NOPE')).toMatchObject({ result: 'unknown', unit: null })
    const other = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await pack(other, 1, 'HL-2')
    expect(await scan(o, 'HL-2')).toMatchObject({
      result: 'already_sold',
      message: `Serial HL-2 was already sold with order #${other.number}.`,
    })
    expect((await shop.unit('HL-1')).status).toBe('in_stock') // nothing saved
  })

  it('hides the customer from a member who cannot read orders', async () => {
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const needs = await shop.run((ctx) =>
      packingSerials(ctx, { orderId: o.id }, { customers: false }),
    )
    expect(needs?.order).toMatchObject({ customerName: null, city: null })
  })
})

describe('booking a courier', () => {
  const provider = new FakeShippingProvider()

  it('records the serials with the label, and cancelling it puts the units back', async () => {
    await shop.add(shop.black, 'HL-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const book = () =>
      shop.run((ctx) => createShipmentForOrder(ctx, provider, o.id, { serials: scans(o, 'HL-1') }))
    const row = await book()
    expect(await shop.unit('HL-1')).toMatchObject({ status: 'sold', orderId: o.id })
    // Tried again: the same label, the same one sale.
    expect((await book()).id).toBe(row.id)
    expect(await shop.life('HL-1')).toEqual(['added', 'packed'])
    await shop.run((ctx) => cancelShipment(ctx, provider, row.id))
    expect(await shop.unit('HL-1')).toMatchObject({
      status: 'in_stock',
      orderId: null,
      orderLineId: null,
      fulfillmentOrderId: null,
      soldAt: null,
    })
    expect(await shop.life('HL-1')).toEqual(['added', 'packed', 'unpacked'])
    expect(await shop.onHand(shop.black)).toBe(10)
  })

  it('a bad serial is refused before the courier is asked for a label', async () => {
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const call = vi.spyOn(provider, 'createShipment')
    await expect(
      shop.run((ctx) => createShipmentForOrder(ctx, provider, o.id, { serials: scans(o, 'NOPE') })),
    ).rejects.toMatchObject({ code: 'SERIAL_UNKNOWN' })
    expect(call).not.toHaveBeenCalled()
    expect(await owner.select().from(shipment)).toEqual([])
    call.mockRestore()
  })

  it('in bulk, one order’s bad serial leaves the others booked', async () => {
    await shop.add(shop.black, 'HL-1')
    const a = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const b = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const results = await shop.run(async (ctx) => [
      ...(await bulkCreateShipments(ctx, provider, [a.id], { serials: scans(a, 'NOPE') })),
      ...(await bulkCreateShipments(ctx, provider, [b.id], { serials: scans(b, 'HL-1') })),
    ])
    expect(results.map((r) => r.ok)).toEqual([false, true])
    expect((await shop.unit('HL-1')).orderId).toBe(b.id)
    expect(await packedOf(a)).toBe(0)
  })

  it('an order in two parcels: each label takes its own serials, and cancels only those', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 2 }])
    const parcels = await shop.run(async (ctx) => {
      await ensureFulfillmentOrders(ctx, o.id)
      const [fo] = await ctx.tx
        .select()
        .from(fulfillmentOrder)
        .where(eq(fulfillmentOrder.orderId, o.id))
      const { restId } = await splitFulfillmentOrder(ctx, o.id, must(fo).id, [
        { orderLineId: line(o), quantity: 1 },
      ])
      return [must(fo).id, must(restId)]
    })
    const rows: { id: string }[] = []
    for (const fulfillmentOrderId of parcels) {
      rows.push(
        await shop.run(async (ctx) =>
          createShipmentForOrder(ctx, provider, o.id, {
            fulfillmentOrderId,
            serials: await serialsForParcel(
              ctx,
              o.id,
              scans(o, 'HL-1', 'HL-2'),
              fulfillmentOrderId,
            ),
          }),
        ),
      )
    }
    expect((await shop.unit('HL-1')).fulfillmentOrderId).toBe(parcels[0])
    expect((await shop.unit('HL-2')).fulfillmentOrderId).toBe(parcels[1])
    await shop.run((ctx) => cancelShipment(ctx, provider, must(rows[0]).id))
    expect((await shop.unit('HL-1')).status).toBe('in_stock')
    expect((await shop.unit('HL-2')).status).toBe('sold')
  })

  it('units packed without a serial can be scanned when the label is booked', async () => {
    await shop.add(shop.black, 'HL-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    await pack(o, 1)
    await shop.run((ctx) =>
      createShipmentForOrder(ctx, provider, o.id, { serials: scans(o, 'HL-1') }),
    )
    expect((await shop.unit('HL-1')).status).toBe('sold')
  })
})

describe('unpacking', () => {
  it('one line or the whole order frees its units, also with tracking off since', async () => {
    await shop.add(shop.black, 'HL-1')
    await shop.add(shop.keyboard, 'W-1')
    const o = await shop.addOrder([
      { variantId: shop.black, quantity: 1 },
      { variantId: shop.keyboard, quantity: 1 },
    ])
    const track = (trackSerials: boolean) =>
      owner.update(product).set({ trackSerials }).where(eq(product.id, shop.mouseProduct))
    const all = () =>
      shop.run((ctx) =>
        fulfilAllLines(ctx, {
          orderId: o.id,
          serials: {
            by: null,
            lines: [
              { lineId: line(o), serials: ['HL-1'] },
              { lineId: line(o, 1), serials: ['W-1'] },
            ],
          },
        }),
      )
    await all()
    await track(false)
    await shop.run((ctx) => undoPackedLine(ctx, o.id, line(o)))
    expect((await shop.unit('HL-1')).status).toBe('in_stock')
    expect((await shop.unit('W-1')).status).toBe('sold')
    await track(true)
    await shop.run((ctx) => undoPacked(ctx, o.id))
    await all()
    await shop.run((ctx) => undoPacked(ctx, o.id))
    expect((await shop.unit('HL-1')).status).toBe('in_stock')
    const [main] = await owner
      .select()
      .from(location)
      .where(and(eq(location.storeId, shop.storeId), eq(location.isDefault, true)))
    expect(await shop.unit('W-1')).toMatchObject({ status: 'in_stock', locationId: main?.id })
  })
})
