/** SOURCE OF TRUTH: tests for our own serial numbers: never twice, one lock, safe to send again */
import {
  createDb,
  inventoryLevel,
  location,
  purchaseOrderLine,
  serialUnit,
  variant,
  variantComponent,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { defaultLocationId } from '../inventory/levels'
import { savePurchaseOrder } from '../inventory/purchase-orders'
import { receivePurchaseOrder } from '../inventory/receiving'
import { correctSerial, writeOffSerials } from './edit'
import { trackedVariants } from './list'
import { cleanPrefix, prefixProblem, suggestPrefix } from './number-rules'
import { makeSerialNumbers, numbersForReceiving, numbersToPrint, serialNumberPlan } from './numbers'
import { must, type SerialShop, seedSerialShop } from './serials.fixture'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const print = { size: '50x25', paper: 'label' }
let shop: SerialShop

beforeEach(async () => {
  await resetDb(owner)
  shop = await seedSerialShop(owner, app)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

type Make = Partial<Parameters<typeof makeSerialNumbers>[1]>
const make = (over: Make = {}, s: SerialShop = shop) =>
  s
    .run((ctx) =>
      makeSerialNumbers(
        ctx,
        {
          requestId: crypto.randomUUID(),
          variantId: s.black,
          prefix: 'HL-',
          count: 3,
          print,
          ...over,
        },
        'staff@example.com',
      ),
    )
    .then((r) => r.serials)

/** An ordered purchase order of 20 black mice. */
async function purchase() {
  const id = await shop.run(async (ctx) =>
    savePurchaseOrder(ctx.tx, ctx.storeId, {
      supplierName: 'Hitscan',
      locationId: await defaultLocationId(ctx.tx, ctx.storeId),
      currency: 'INR',
      fxRate: '1',
      markOrdered: true,
      lines: [{ variantId: shop.black, quantity: 20, unitPriceMinor: 400000 }],
    }),
  )
  const [line] = await owner
    .select()
    .from(purchaseOrderLine)
    .where(eq(purchaseOrderLine.purchaseOrderId, id))
  return { id, lineId: must(line).id }
}

describe('prefixes', () => {
  it('takes letters, digits and dashes, and suggests one from the SKU', () => {
    expect(cleanPrefix(' veil- ')).toBe('VEIL-')
    expect(prefixProblem('VEIL-')).toBeNull()
    expect(prefixProblem(' ')).toBe('empty')
    expect(prefixProblem('-A')).toBe('letters')
    expect(prefixProblem('VÉIL')).toBe('letters')
    expect(prefixProblem('A'.repeat(13))).toBe('long')
    expect(suggestPrefix({ sku: 'VEIL-BLK', title: 'x' })).toBe('VEIL-')
    expect(suggestPrefix({ sku: 'HYPERLIGHTN-BLACK', title: 'x' })).toBe('HYPERLIG-')
    expect(suggestPrefix({ sku: null, title: 'Glide pad' })).toBe('GLIDE-')
    expect(suggestPrefix({ sku: null, title: 'माउस' })).toBe('SN-')
  })
})

describe('units already in stock', () => {
  it('makes the numbers, records the units and leaves the stock count alone', async () => {
    expect(await make({ prefix: ' hl-' })).toEqual(['HL-00001', 'HL-00002', 'HL-00003'])
    expect((await shop.unit('HL-00001')).status).toBe('in_stock')
    expect(await shop.life('HL-00001')).toEqual(['added'])
    expect(await shop.onHand(shop.black)).toBe(10)
    // Another colour with the same prefix goes on where the first one stopped.
    expect(await make({ variantId: shop.white, count: 2 })).toEqual(['HL-00004', 'HL-00005'])
  })

  it('people pressing at once never get the same number, also for two products', async () => {
    const all = await Promise.all(
      [shop.black, shop.white, shop.keyboard].flatMap((variantId) => [
        make({ variantId, count: 5 }),
        make({ variantId, count: 5 }),
      ]),
    )
    expect(new Set(all.flat()).size).toBe(30)
    expect(await owner.$count(serialUnit)).toBe(30)
  })

  it('the same press sent again, even at the same time, gives the same numbers', async () => {
    const requestId = crypto.randomUUID()
    const [a, b] = await Promise.all([make({ requestId }), make({ requestId })])
    expect(a).toEqual(b)
    expect(await make({ requestId })).toEqual(a)
    expect(await owner.$count(serialUnit)).toBe(3)
    await expect(make({ requestId, variantId: shop.white })).rejects.toMatchObject({
      code: 'SERIAL_NOT_FOUND',
    })
  })

  it('skips numbers typed by hand, removed or corrected before', async () => {
    await shop.add(shop.keyboard, 'hl-00002') // another product, small letters
    expect(await make({ count: 2 })).toEqual(['HL-00001', 'HL-00003'])
    const gone = await shop.unit('HL-00003')
    const fixed = await shop.unit('HL-00001')
    await shop.run((ctx) => writeOffSerials(ctx, { ids: [gone.id] }, null))
    await shop.run((ctx) => correctSerial(ctx, { id: fixed.id, serial: 'ZZ-9' }, null))
    expect(await make({ count: 1 })).toEqual(['HL-00004'])
    // KB1 + 00001 is also KB + 100001.
    await shop.add(shop.keyboard, 'KB100001')
    expect(await make({ variantId: shop.white, prefix: 'KB1', count: 1 })).toEqual(['KB100002'])
  })

  it('never uses a number again after its product is deleted', async () => {
    await make()
    await owner.delete(serialUnit)
    await owner.delete(inventoryLevel).where(eq(inventoryLevel.variantId, shop.black))
    await owner.delete(variantComponent)
    await owner.delete(variant).where(eq(variant.id, shop.black))
    expect(await make({ variantId: shop.white, count: 1 })).toEqual(['HL-00004'])
  })

  it('makes no more than the units without a number, also when two people press', async () => {
    await expect(make({ count: 11 })).rejects.toMatchObject({
      code: 'SERIAL_TOO_MANY',
      message: 'Only 10 units in stock have no number.',
    })
    const both = await Promise.allSettled([make({ count: 10 }), make({ count: 10 })])
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await owner.$count(serialUnit)).toBe(10)
  })

  it('refuses a bad prefix, count or product, and keeps nothing', async () => {
    await expect(make({ prefix: 'A B!' })).rejects.toMatchObject({ code: 'SERIAL_EMPTY' })
    await expect(make({ count: 0 })).rejects.toMatchObject({ code: 'SERIAL_TOO_MANY' })
    await expect(make({ count: 1001 })).rejects.toMatchObject({ code: 'SERIAL_TOO_MANY' })
    await expect(make({ variantId: shop.pad })).rejects.toMatchObject({ code: 'SERIALS_OFF' })
    await expect(make({ variantId: shop.twin })).rejects.toMatchObject({ code: 'SERIALS_OFF' })
    expect(await make({ count: 1 })).toEqual(['HL-00001'])
  })

  it('puts the units at the locations that miss serials', async () => {
    const [second] = await owner
      .insert(location)
      .values({ storeId: shop.storeId, name: 'Godown' })
      .returning()
    const godown = must(second).id
    await owner
      .insert(inventoryLevel)
      .values({ storeId: shop.storeId, variantId: shop.black, locationId: godown, onHand: 15 })
    await make({ count: 20 })
    const rows = await owner.select({ at: serialUnit.locationId }).from(serialUnit)
    expect(rows.filter((r) => r.at === godown)).toHaveLength(15)
    expect(rows.filter((r) => r.at !== godown)).toHaveLength(5)
  })

  it('another shop has its own numbers and cannot reach these', async () => {
    await make()
    const other = await seedSerialShop(owner, app)
    expect(await make({}, other)).toEqual(['HL-00001', 'HL-00002', 'HL-00003'])
    await expect(make({ variantId: shop.black }, other)).rejects.toMatchObject({
      code: 'SERIAL_NOT_FOUND',
    })
    await expect(
      other.run((ctx) =>
        numbersToPrint(ctx, { variantId: shop.black, serials: ['HL-00001'], print }),
      ),
    ).rejects.toMatchObject({ code: 'SERIAL_NOT_FOUND' })
  })
})

describe('what the dialog shows', () => {
  it('suggests the prefix and the next numbers, then what this shop used last', async () => {
    const plan = (variantId: string, prefix?: string) =>
      shop.run((ctx) => serialNumberPlan(ctx, { variantId, prefix, count: 2 }))
    expect(await plan(shop.black)).toEqual({
      prefix: 'HYPERLIG-',
      first: 'HYPERLIG-00001',
      last: 'HYPERLIG-00002',
      lastPrint: null,
    })
    await make()
    const serials = ['HL-00002', 'HL-00003']
    const a4 = { size: '40x20', paper: 'a4' }
    expect(
      await shop.run((ctx) => numbersToPrint(ctx, { variantId: shop.black, serials, print: a4 })),
    ).toEqual({ title: 'Hyperlight N', variantTitle: 'Black', serials })
    // The other colour carries on with the product's prefix and the shop's paper.
    expect(await plan(shop.white)).toMatchObject({
      prefix: 'HL-',
      first: 'HL-00004',
      lastPrint: a4,
    })
    expect(await plan(shop.white, 'k-')).toMatchObject({ prefix: 'K-', last: 'K-00002' })
  })

  it('prints only numbers made here for this product', async () => {
    await make()
    await shop.add(shop.black, 'FACTORY-1')
    for (const serials of [['FACTORY-1'], ['HL-00001', 'NOPE'], []]) {
      await expect(
        shop.run((ctx) => numbersToPrint(ctx, { variantId: shop.black, serials, print })),
      ).rejects.toMatchObject({ code: 'SERIAL_NOT_FOUND' })
    }
  })

  it('tells products we number from products that are scanned', async () => {
    const numbering = async (variantId: string) =>
      (await shop.run((ctx) => trackedVariants(ctx, { limit: 50 }))).find(
        (v) => v.variantId === variantId,
      )?.numbering
    expect(await numbering(shop.black)).toBeNull()
    await make()
    await shop.add(shop.keyboard, 'A02B')
    expect(await numbering(shop.black)).toBe('made')
    expect(await numbering(shop.keyboard)).toBe('scanned')
  })
})

describe('receiving a purchase order', () => {
  const waiting = async (id: string) =>
    must((await shop.run((ctx) => numbersForReceiving(ctx, id)))[0])

  it('keeps the numbers on the line until it is received, then they are its units', async () => {
    const { id, lineId } = await purchase()
    const at = { purchaseOrderLineId: lineId }
    expect(await waiting(id)).toEqual({ lineId, numbering: null, made: [] })
    const made = await make({ ...at, count: 5 })
    expect(await owner.$count(serialUnit)).toBe(0)
    expect(await waiting(id)).toEqual({ lineId, numbering: 'made', made })
    await expect(make({ ...at, count: 16 })).rejects.toMatchObject({
      message: 'Only 15 units still to come have no number.',
    })

    const result = await shop.run((ctx) =>
      receivePurchaseOrder(ctx.tx, ctx.storeId, {
        id,
        receipts: [{ lineId, accepted: 3, rejected: 2, serials: made.slice(0, 3) }],
      } as Parameters<typeof receivePurchaseOrder>[2]),
    )
    expect(result.serials).toEqual({ added: 3, refused: [] })
    expect(await shop.life('HL-00001')).toEqual(['received'])
    expect((await shop.unit('HL-00001')).purchaseOrderLineId).toBe(lineId)
    expect((await waiting(id)).made).toEqual(made.slice(3))
    // 15 still to come, 2 of them already have a sticker.
    expect(await make({ ...at, count: 13 })).toHaveLength(13)
    await expect(make({ ...at, count: 1 })).rejects.toMatchObject({
      message: 'Every unit still to come already has a number.',
    })
  })

  it('refuses a line of another product', async () => {
    const { lineId } = await purchase()
    await expect(
      make({ purchaseOrderLineId: lineId, variantId: shop.white }),
    ).rejects.toMatchObject({ code: 'SERIAL_LINE_NOT_FOUND' })
  })
})
