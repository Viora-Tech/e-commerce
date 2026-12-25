/** SOURCE OF TRUTH: tests for serials on returns, RTOs, exchanges, claims and replacements, the warranty a unit shows, and the claim check */
import {
  brandClaim,
  createDb,
  order,
  orderLine,
  returnRequest,
  serialUnit,
  shipment,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { fulfilOrderLines } from '../order/fulfil'
import { markReplacement, removeReplacement } from '../order/replacement'
import { undoPacked } from '../order/undo-packed'
import { sendNewItem } from '../returns/replacement-order'
import { reshipReturn } from '../returns/resolve'
import { recordRtoForShipment } from '../returns/rto'
import {
  approveReturn,
  receiveReturn,
  requestReturn,
  restockReturn,
  saveReturnPolicy,
} from '../returns/service'
import { requestWarranty, saveTestResult, sendItemBack } from '../returns/warranty'
import { createShipmentForOrder } from '../shipping/shipments'
import { checkClaimSerial } from './claim-check'
import { listSerials, serialTotals } from './list'
import { unitsForReturn } from './returned'
import { must, type SerialShop, seedSerialShop } from './serials.fixture'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const viewer = { customers: true }
const BY = 'staff@example.com'
let shop: SerialShop

beforeEach(async () => {
  await resetDb(owner)
  shop = await seedSerialShop(owner, app)
  await shop.run((ctx) => saveReturnPolicy(ctx, { warranty: { enabled: true } }))
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** An order of black mice, packed with these serials and delivered. */
async function sold(serials: string[], quantity = serials.length, deliveredAt = new Date()) {
  const o = await shop.addOrder([{ variantId: shop.black, quantity }])
  const lineId = must(o.lines[0])
  await shop.run((ctx) =>
    fulfilOrderLines(ctx, {
      orderId: o.id,
      lines: [{ lineId, quantity }],
      serials: { lines: [{ lineId, serials }], by: BY },
    }),
  )
  await owner.update(order).set({ deliveredAt }).where(eq(order.id, o.id))
  return { ...o, lineId }
}

type Sold = { id: string; lineId: string }

async function comeBack(o: Sold, restock = true) {
  const r = await shop.run((ctx) =>
    requestReturn(ctx, {
      orderId: o.id,
      lines: [{ orderLineId: o.lineId, quantity: 1 }],
      reason: 'other',
      requestedBy: 'merchant',
    }),
  )
  await shop.run(async (ctx) => {
    if (r.status === 'requested') await approveReturn(ctx, r.id)
    await receiveReturn(ctx, r.id, { condition: 'good', restock, by: BY })
  })
  return r
}

describe('returns', () => {
  it('a restocked return puts the unit back in stock; one kept aside is returned', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    await comeBack(await sold(['HL-1']))
    expect((await shop.unit('HL-1')).status).toBe('in_stock')
    expect(await shop.life('HL-1')).toEqual(['added', 'packed', 'returned', 'restocked'])

    const aside = await comeBack(await sold(['HL-2']), false)
    expect(await shop.unit('HL-2')).toMatchObject({ status: 'returned', returnRequestId: aside.id })
    await shop.run((ctx) => restockReturn(ctx, aside.id))
    expect((await shop.unit('HL-2')).status).toBe('in_stock')
    // Sold again to somebody else.
    const next = await sold(['HL-2'])
    expect(await shop.unit('HL-2')).toMatchObject({ orderId: next.id, returnRequestId: null })
  })

  it('one of two units came back: nothing is guessed, a scan settles it', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const o = await sold(['HL-1', 'HL-2'])
    const r = await comeBack(o, false)
    expect((await shop.unit('HL-1')).status).toBe('sold')
    const choice = await shop.run((ctx) => unitsForReturn(ctx, r.id))
    expect(choice.mustPick).toBe(true)
    expect(choice.quantity).toBe(1)
    expect(choice.units.map((u) => u.serial).sort()).toEqual(['HL-1', 'HL-2'])
    // One unit came back, so two serials cannot be put back in stock.
    await expect(
      shop.run((ctx) => restockReturn(ctx, r.id, { serials: ['HL-1', 'HL-2'] })),
    ).rejects.toMatchObject({ code: 'SERIAL_TOO_MANY' })
    await expect(
      shop.run((ctx) => restockReturn(ctx, r.id, { serials: ['NOPE'] })),
    ).rejects.toMatchObject({ code: 'SERIAL_NOT_ON_RETURN' })
    await shop.run((ctx) => restockReturn(ctx, r.id, { serials: ['hl-2'] }))
    expect((await shop.unit('HL-2')).status).toBe('in_stock')
    expect((await shop.unit('HL-1')).status).toBe('sold')
    const seen = await shop.run((ctx) => checkClaimSerial(ctx, { returnId: r.id }, viewer))
    expect(seen).toMatchObject({ result: 'no_serial', cameBack: ['HL-2'] })
    // The other one later is the only one left, so it is known.
    await comeBack(o, false)
    expect((await shop.unit('HL-1')).status).toBe('returned')
  })

  it('a parcel that came back (RTO) returns its units, and sending it again sells them', async () => {
    const provider = new FakeShippingProvider()
    await shop.add(shop.black, 'HL-1')
    const o = await shop.addOrder([{ variantId: shop.black, quantity: 1 }])
    const lineId = must(o.lines[0])
    const task = await shop.run(async (ctx) => {
      const row = await createShipmentForOrder(ctx, provider, o.id, {
        serials: { lines: [{ lineId, serials: ['HL-1'] }], by: BY },
      })
      await ctx.tx.update(shipment).set({ status: 'rto' }).where(eq(shipment.id, row.id))
      return recordRtoForShipment(ctx, row)
    })
    expect((await shop.unit('HL-1')).status).toBe('returned')
    await shop.run((ctx) => restockReturn(ctx, must(task).id))
    expect((await shop.unit('HL-1')).status).toBe('in_stock')
    await shop.run((ctx) => reshipReturn(ctx, must(task).id, provider))
    expect(await shop.unit('HL-1')).toMatchObject({ status: 'sold', orderId: o.id })
    expect(await shop.life('HL-1')).toEqual(['added', 'packed', 'returned', 'restocked', 'packed'])
  })
})

/** A warranty claim on the order, received and tested. */
async function claimed(o: Sold, serialNumber?: string) {
  const r = await shop.run((ctx) =>
    requestWarranty(ctx, {
      orderId: o.id,
      orderLineId: o.lineId,
      problem: 'not_on',
      requestedBy: 'merchant',
      serialNumber,
    }),
  )
  await shop.run(async (ctx) => {
    await approveReturn(ctx, r.id)
    await receiveReturn(ctx, r.id, { condition: 'damaged', restock: false })
    await saveTestResult(ctx, r.id, { result: 'fault' })
  })
  return r
}

describe('warranty claims', () => {
  it('the claim’s serial says which unit came back; the new unit is linked when packed', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2', 'HL-3')
    const o = await sold(['HL-1', 'HL-2'])
    const r = await claimed(o, 'hl-2')
    expect((await shop.unit('HL-2')).status).toBe('returned')
    expect((await shop.unit('HL-1')).status).toBe('sold')
    const sent = await shop.run((ctx) => sendNewItem(ctx, r.id, BY))
    expect(await shop.unit('HL-2')).toMatchObject({ status: 'replaced', replacedById: null })
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, sent.orderId))
    const lineId = must(line).id
    const pack = () =>
      shop.run((ctx) =>
        fulfilOrderLines(ctx, {
          orderId: sent.orderId,
          lines: [{ lineId, quantity: 1 }],
          serials: { lines: [{ lineId, serials: ['HL-3'] }], by: BY },
        }),
      )
    await pack()
    const fresh = await shop.unit('HL-3')
    expect((await shop.unit('HL-2')).replacedById).toBe(fresh.id)
    const { rows, counts } = await shop.run((ctx) => listSerials(ctx, { search: 'HL-3' }, viewer))
    expect(rows[0]).toMatchObject({ replaces: { serial: 'HL-2' }, status: 'sold' })
    expect(counts.sold).toBe(1)
    expect(await shop.run((ctx) => serialTotals(ctx))).toMatchObject({
      replaced: 1,
      withCustomers: 2,
      waitingForBrand: 0,
    })
    // Unpacked again: the faulty unit waits for its new one once more.
    await shop.run((ctx) => undoPacked(ctx, sent.orderId))
    expect((await shop.unit('HL-2')).replacedById).toBeNull()
    await pack()
    expect((await shop.unit('HL-2')).replacedById).toBe(fresh.id)
  })

  it('counts only replaced units whose own claim waits for the brand', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const first = await claimed(await sold(['HL-1']), 'hl-1')
    const second = await claimed(await sold(['HL-2']), 'hl-2')
    await shop.run((ctx) => sendNewItem(ctx, first.id, BY))
    await shop.run((ctx) => sendNewItem(ctx, second.id, BY))
    await owner.insert(brandClaim).values([
      { storeId: shop.storeId, returnRequestId: first.id, brand: 'Hitscan', askedPaise: 100 },
      {
        storeId: shop.storeId,
        returnRequestId: second.id,
        brand: 'Hitscan',
        askedPaise: 100,
        status: 'approved',
      },
    ])
    expect(await shop.run((ctx) => serialTotals(ctx))).toMatchObject({
      replaced: 2,
      waitingForBrand: 1,
    })
  })

  it('the same item sent back to the customer is with them again', async () => {
    await shop.add(shop.black, 'HL-1')
    const o = await sold(['HL-1'])
    const r = await claimed(o)
    expect((await shop.unit('HL-1')).status).toBe('returned')
    await shop.run((ctx) => sendItemBack(ctx, r.id, {}, BY))
    expect(await shop.unit('HL-1')).toMatchObject({ status: 'sold', orderId: o.id })
    // A second claim on it is about the same unit.
    await claimed(o)
    expect((await shop.unit('HL-1')).status).toBe('returned')
  })

  it('checks a claim’s serial against the unit we sent, and changes nothing', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const o = await sold(['HL-1'])
    const other = await sold(['HL-2'])
    const bare = await sold([], 1)
    const check = (at: Sold, serial?: string) =>
      shop.run((ctx) =>
        checkClaimSerial(ctx, { orderId: at.id, orderLineId: at.lineId, serial }, viewer),
      )
    expect(await check(o, ' hl-1')).toMatchObject({ result: 'match', sent: ['HL-1'] })
    expect(await check(o, 'HL-2')).toMatchObject({
      result: 'other_order',
      unit: { order: { number: other.number, customerName: 'Asha Verma' } },
    })
    expect(await check(o, 'FAKE')).toMatchObject({ result: 'not_ours', unit: null })
    expect(await check(bare, 'FAKE')).toMatchObject({ result: 'none_recorded', sent: [] })
    expect(await check(o)).toMatchObject({ result: 'no_serial' })
    const r = await shop.run((ctx) =>
      requestWarranty(ctx, {
        orderId: o.id,
        orderLineId: o.lineId,
        problem: 'not_on',
        requestedBy: 'merchant',
        serialNumber: 'HL-1',
      }),
    )
    const own = await shop.run((ctx) => checkClaimSerial(ctx, { returnId: r.id }, viewer))
    expect(own).toMatchObject({ result: 'match', serial: 'HL-1' })
    const [row] = await owner.select().from(returnRequest).where(eq(returnRequest.id, r.id))
    expect(must(row).status).toBe('requested')
  })
})

describe('mark as replacement', () => {
  const mark = (orderId: string, replacesOrderId: string) =>
    shop.run((ctx) =>
      markReplacement(ctx, { orderId, replacesOrderId, itemState: 'not_returning' }, BY),
    )

  it('links the two units when the new one is already packed, and removing the link undoes it', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const old = await sold(['HL-1'])
    const made = await sold(['HL-2'])
    await mark(made.id, old.id)
    expect(await shop.unit('HL-1')).toMatchObject({
      status: 'replaced',
      replacedById: (await shop.unit('HL-2')).id,
    })
    await shop.run((ctx) => removeReplacement(ctx, made.id, BY))
    expect(await shop.unit('HL-1')).toMatchObject({ status: 'sold', replacedById: null })
    expect(await shop.life('HL-1')).toEqual(['added', 'packed', 'replaced', 'replacement_undone'])
  })

  it('one new unit for an order of two: which one is faulty is not guessed', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2', 'HL-3')
    const old = await sold(['HL-1', 'HL-2'])
    const made = await sold(['HL-3'])
    await mark(made.id, old.id)
    const units = await owner.select().from(serialUnit)
    expect(units.map((u) => u.status)).toEqual(['sold', 'sold', 'sold'])
  })
})

describe('the warranty a unit shows', () => {
  it('comes from the claim rules and the delivery day', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    await sold(['HL-1'], 1, new Date(Date.now() - 400 * 86_400_000))
    const rows = async () =>
      (await shop.run((ctx) => listSerials(ctx, { sort: 'serial' }, viewer))).rows.map(
        (r) => r.warranty,
      )
    const rule = (length: number, enabled: boolean) =>
      shop.run((ctx) => saveReturnPolicy(ctx, { warranty: { length, enabled } }))
    expect(await rows()).toMatchObject([{ state: 'ended', daysLeft: 0 }, { state: 'not_sold' }])
    await rule(24, true)
    const [covered] = await rows()
    expect(covered).toMatchObject({ state: 'covered', startFrom: 'delivered' })
    expect(must(covered).daysLeft).toBeGreaterThan(300)
    // Claims off and no rule for the product: no length was ever chosen, so none is claimed.
    await rule(24, false)
    expect(await rows()).toMatchObject([{ state: 'none' }, { state: 'none' }])
  })
})
