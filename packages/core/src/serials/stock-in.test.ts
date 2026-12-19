/** SOURCE OF TRUTH: tests for putting serials on record, the list and its totals, corrections and removals */
import { createDb, product, purchaseOrderLine, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { defaultLocationId } from '../inventory/levels'
import { savePurchaseOrder } from '../inventory/purchase-orders'
import { receivePurchaseOrder } from '../inventory/receiving'
import { importSerials } from './add'
import { correctSerial, writeOffSerials } from './edit'
import { listSerials, serialTotals, trackedVariants } from './list'
import { findSerial, serialUnitDetail } from './lookup'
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

/** An ordered purchase order of 20 black mice and 5 pads. */
async function purchase() {
  const locationId = await shop.run((ctx) => defaultLocationId(ctx.tx, ctx.storeId))
  const id = await shop.run((ctx) =>
    savePurchaseOrder(ctx.tx, ctx.storeId, {
      supplierName: 'Hitscan',
      locationId,
      currency: 'INR',
      fxRate: '1',
      markOrdered: true,
      lines: [
        { variantId: shop.black, quantity: 20, unitPriceMinor: 400000 },
        { variantId: shop.pad, quantity: 5, unitPriceMinor: 10000 },
      ],
    }),
  )
  return { id }
}

describe('adding serials by hand', () => {
  it('adds each good serial and refuses only the bad ones', async () => {
    const first = await shop.add(shop.black, 'HL-1', ' hl-2 ', 'HL-2', '', 'HL-3')
    expect(first.added.map((a) => a.serial)).toEqual(['HL-1', 'hl-2', 'HL-3'])
    expect(first.refused).toEqual([
      { serial: 'HL-2', reason: 'twice', message: 'Serial HL-2 is in the list twice.' },
    ])
    const again = await shop.add(shop.black, 'hl-1', 'HL-4')
    expect(again.added.map((a) => a.serial)).toEqual(['HL-4'])
    expect(again.refused).toEqual([
      { serial: 'hl-1', reason: 'in_stock', message: 'Serial HL-1 is already in stock.' },
    ])
    expect(await shop.onHand(shop.black)).toBe(10) // counts never move
    expect(await shop.life('HL-1')).toEqual(['added'])
  })

  it('two people adding the same list at once leave one unit of each', async () => {
    const both = await Promise.all([
      shop.add(shop.black, 'A-1', 'A-2'),
      shop.add(shop.black, 'A-2', 'A-1'),
    ])
    expect(both.flatMap((b) => b.added)).toHaveLength(2)
    expect(both.flatMap((b) => b.refused)).toHaveLength(2)
  })

  it('refuses a product that does not track serials, and a bundle', async () => {
    await expect(shop.add(shop.pad, 'P-1')).rejects.toMatchObject({ code: 'SERIALS_OFF' })
    await expect(shop.add(shop.twin, 'T-1')).rejects.toMatchObject({ code: 'SERIALS_OFF' })
    await expect(shop.add(shop.black, ' ')).rejects.toMatchObject({ code: 'SERIAL_EMPTY' })
  })

  it('two brands can use the same serial: a look-up gives both', async () => {
    await shop.add(shop.black, '00871')
    await shop.add(shop.keyboard, '00871')
    const found = await shop.run((ctx) => findSerial(ctx, ' 00871 ', viewer))
    expect(found.map((f) => f.product.title).sort()).toEqual(['Hyperlight N', 'Wooting 80HE'])
    expect(await shop.run((ctx) => findSerial(ctx, 'NOPE', viewer))).toEqual([])
  })

  it('imports rows by SKU and names the rows it left out', async () => {
    const out = await shop.run((ctx) =>
      importSerials(
        ctx,
        {
          rows: [
            { sku: 'hyperlightn-black', serial: 'I-1' },
            { sku: 'HYPERLIGHTN-WHITE', serial: 'I-2' },
            { sku: 'NOPE', serial: 'I-3' },
            { sku: 'GLIDEPAD-DEFAULT', serial: 'I-4' },
          ],
        },
        null,
      ),
    )
    expect(out.added.map((a) => a.serial)).toEqual(['I-1', 'I-2'])
    expect(out.refused.map((r) => [r.serial, r.reason])).toEqual([
      ['I-3', 'unknown_sku'],
      ['I-4', 'serials_off'],
    ])
  })
})

describe('receiving a purchase order', () => {
  it('records the scanned units with the order, and works without any', async () => {
    const po = await purchase()
    const [mice, pads] = await linesOf(po.id)
    const result = await receive(po.id, [
      { lineId: mice, accepted: 3, rejected: 1, serials: ['R-1', 'R-2', 'r-1'] },
      { lineId: pads, accepted: 5, rejected: 0, serials: ['X-1'] },
    ])
    expect(result.units).toBe(8)
    expect(result.serials).toEqual({
      added: 2,
      refused: [
        {
          lineId: mice,
          serial: 'r-1',
          reason: 'twice',
          message: 'Serial r-1 is in the list twice.',
        },
      ],
    })
    const unit = await shop.unit('R-1')
    expect(unit).toMatchObject({ status: 'in_stock', purchaseOrderLineId: mice })
    expect(unit.purchaseOrderReceiptId).toBe(result.receiptId)
    expect(await shop.life('R-1')).toEqual(['received'])
    const detail = await shop.run((ctx) => serialUnitDetail(ctx, unit.id, viewer))
    expect(detail.supplier?.name).toBe('Hitscan')
    expect(detail.cameInWith?.number).toBe(1)
    expect(detail.life[0]).toMatchObject({ kind: 'received', purchaseOrder: { number: 1 } })

    // An older client sends no serials: the same receipt as ever.
    const plain = await receive(po.id, [{ lineId: mice, accepted: 2, rejected: 0 }])
    expect(plain).toMatchObject({ units: 2, serials: { added: 0, refused: [] } })
  })

  it('refuses more serials than units before anything is received', async () => {
    const po = await purchase()
    const [mice] = await linesOf(po.id)
    await expect(
      receive(po.id, [{ lineId: mice, accepted: 1, rejected: 0, serials: ['R-1', 'R-2'] }]),
    ).rejects.toMatchObject({ code: 'SERIAL_TOO_MANY' })
    expect(await shop.onHand(shop.black)).toBe(10)
  })

  it('a repeated receipt does not add a serial twice', async () => {
    const po = await purchase()
    const [mice] = await linesOf(po.id)
    const all = [{ lineId: mice, accepted: 20, rejected: 0, serials: ['R-1', 'R-2'] }]
    await receive(po.id, all)
    expect((await receive(po.id, all)).serials).toEqual({ added: 0, refused: [] })
    expect(await shop.life('R-1')).toEqual(['received'])
  })

  const receive = (
    id: string,
    receipts: { lineId: string; accepted: number; rejected: number; serials?: string[] }[],
  ) =>
    withStore(app, shop.storeId, (tx) =>
      receivePurchaseOrder(tx, shop.storeId, { id, receipts }, null, 'staff@example.com'),
    )
})

async function linesOf(purchaseOrderId: string): Promise<[string, string]> {
  const rows = await owner
    .select()
    .from(purchaseOrderLine)
    .where(eq(purchaseOrderLine.purchaseOrderId, purchaseOrderId))
  return [
    must(rows.find((r) => r.variantId === shop.black)).id,
    must(rows.find((r) => r.variantId === shop.pad)).id,
  ]
}

describe('the list and its totals', () => {
  it('counts missing serials per variant, never below 0, only for products that track them', async () => {
    await shop.add(shop.black, ...Array.from({ length: 12 }, (_, i) => `B-${i}`))
    await shop.add(shop.white, 'W-1')
    const totals = await shop.run((ctx) => serialTotals(ctx))
    // Black has 10 on hand and 12 scanned (0 missing), white 9 missing, the keyboard 10.
    expect(totals).toMatchObject({ inStock: 13, withCustomers: 0, missing: 19, trackedProducts: 2 })
    const missing = await shop.run((ctx) => trackedVariants(ctx, { missingOnly: true, limit: 50 }))
    expect(missing.map((m) => [m.title, m.variantTitle, m.missing])).toEqual([
      ['Hyperlight N', 'White', 9],
      ['Wooting 80HE', 'Default', 10],
    ])
    await owner
      .update(product)
      .set({ trackSerials: false })
      .where(eq(product.id, shop.keyboardProduct))
    expect((await shop.run((ctx) => serialTotals(ctx))).missing).toBe(9)
  })

  it('searches, filters by product and pages, with a count on each tab', async () => {
    await shop.add(shop.black, 'HL-001', 'HL-002', 'HL-003')
    await shop.add(shop.keyboard, 'W-001')
    const list = (f: Parameters<typeof listSerials>[1]) =>
      shop.run((ctx) => listSerials(ctx, f, viewer))
    const page = await list({ perPage: 2, sort: 'serial', search: 'hl-0' })
    expect(page.rows.map((r) => r.serial)).toEqual(['HL-001', 'HL-002'])
    expect(page.total).toBe(3)
    expect((await list({ perPage: 2, page: 2, sort: 'serial', search: 'hl 0' })).total).toBe(0)
    expect((await list({ productId: shop.keyboardProduct })).rows.map((r) => r.serial)).toEqual([
      'W-001',
    ])
    const all = await list({})
    expect(all.counts).toEqual({ all: 4, in_stock: 4, sold: 0, replaced: 0, returned: 0 })
    expect(all.rows[0]).toMatchObject({
      order: null,
      cameInWith: null,
      warranty: { state: 'none' },
    })
  })
})

describe('corrections and removals', () => {
  it('corrects a serial and keeps the old one on its life', async () => {
    await shop.add(shop.black, 'HL-1', 'HL-2')
    const unit = await shop.unit('HL-1')
    await shop.run((ctx) => correctSerial(ctx, { id: unit.id, serial: ' HL-9 ' }, 'me@example.com'))
    const detail = await shop.run((ctx) => serialUnitDetail(ctx, unit.id, viewer))
    expect(detail.serial).toBe('HL-9')
    expect(detail.life[0]).toMatchObject({
      kind: 'corrected',
      note: 'HL-1',
      author: 'me@example.com',
    })
    await expect(
      shop.run((ctx) => correctSerial(ctx, { id: unit.id, serial: 'hl-2' }, null)),
    ).rejects.toMatchObject({ code: 'SERIAL_TAKEN' })
  })

  it('removes a lost unit, and scanning it in again brings it back', async () => {
    await shop.add(shop.black, 'HL-1')
    const unit = await shop.unit('HL-1')
    const out = await shop.run((ctx) =>
      writeOffSerials(ctx, { ids: [unit.id], reason: 'Lost' }, null),
    )
    expect(out).toEqual({ writtenOff: 1, refused: [] })
    expect((await shop.unit('HL-1')).status).toBe('written_off')
    expect(await shop.onHand(shop.black)).toBe(10)
    expect((await shop.add(shop.black, 'HL-1')).added).toHaveLength(1)
    expect((await shop.unit('HL-1')).status).toBe('in_stock')
    expect(await shop.life('HL-1')).toEqual(['added', 'written_off', 'added'])
  })
})
