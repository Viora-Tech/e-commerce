/** SOURCE OF TRUTH: "Also update the cost on orders already sold" tests — WHAT: after a purchase order is costed, sold lines with no cost, or ones this order costed before, take its landed unit cost; another order's cost and hand-fixed costs stay; snapshots, cancelled, refunded, test and draft orders and stock stay as they are / WHY: owner request 4 Dec 2026 (manual BoE refills done by hand before), narrowed 5 Dec (shipment B overwrote A's costs) */
import {
  cart,
  cartLine,
  createDb,
  inventoryAdjustment,
  inventoryLevel,
  order,
  orderLine,
  product,
  purchaseOrderLine,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { placeOrderAndPay } from '../order/place-order'
import { FakePaymentProvider } from '../providers/payment'
import { addPurchaseCharge } from './charges'
import { defaultLocationId } from './levels'
import { landedCostByVariant, updatePastOrderCosts } from './past-order-costs'
import { savePurchaseOrder } from './purchase-orders'
import { receivePurchaseOrder } from './receiving'
import { applyCostToSoldLines, soldLinesForPurchaseOrder } from './sold-order-costs'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** A store with three variants on the shelf: two with no cost yet, one at ₹400. */
async function seed(slug: string) {
  const [s] = await owner
    .insert(store)
    .values({ slug, name: slug, payments: { enabled: ['razorpay'] } })
    .returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  const variants = await owner
    .insert(variant)
    .values(
      [
        { title: 'White', costPaise: null },
        { title: 'Black', costPaise: 40_000 },
        { title: 'Pink', costPaise: null },
      ].map((v) => ({
        storeId,
        productId: p?.id as string,
        title: v.title,
        costPaise: v.costPaise,
        pricePaise: 118_000,
        weightGrams: 100,
      })),
    )
    .returning()
  for (const v of variants)
    await owner.insert(inventoryLevel).values({ storeId, variantId: v.id, onHand: 20 })
  const loc = await withStore(app, storeId, (tx) => defaultLocationId(tx, storeId))
  return {
    storeId,
    loc,
    white: variants[0]?.id as string,
    black: variants[1]?.id as string,
    pink: variants[2]?.id as string,
  }
}
type Ctx = Awaited<ReturnType<typeof seed>>

/** One unit sold; returns the order and its line. */
async function sell(storeId: string, variantId: string) {
  const [c] = await owner.insert(cart).values({ storeId }).returning()
  await owner.insert(cartLine).values({
    storeId,
    cartId: c?.id as string,
    variantId,
    quantity: 1,
    unitPricePaise: 118_000,
  })
  const placed = await placeOrderAndPay(app, storeId, {
    cartId: c?.id as string,
    paymentProvider: new FakePaymentProvider({ mode: 'capture', id: 'razorpay' }),
    orderAgain: true,
    checkout: {
      email: 'a@example.com',
      phone: '9820012345',
      name: 'Aarav',
      address: { line1: '1 Road', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
    },
  })
  const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
  return { orderId: placed.orderId, lineId: line?.id as string }
}

const lineOf = async (id: string) =>
  (await owner.select().from(orderLine).where(eq(orderLine.id, id)))[0]

/** 10 white and 10 black at ₹800, ordered and fully received. */
async function receivedOrder(c: Ctx) {
  const id = await withStore(app, c.storeId, (tx) =>
    savePurchaseOrder(tx, c.storeId, {
      supplierName: 'Shenzhen Mice',
      locationId: c.loc,
      currency: 'INR',
      fxRate: '1',
      markOrdered: true,
      lines: [
        { variantId: c.white, quantity: 10, unitPriceMinor: 80_000 },
        { variantId: c.black, quantity: 10, unitPriceMinor: 80_000 },
      ],
    }),
  )
  await withStore(app, c.storeId, async (tx) => {
    const lines = await tx
      .select()
      .from(purchaseOrderLine)
      .where(eq(purchaseOrderLine.purchaseOrderId, id))
    await receivePurchaseOrder(tx, c.storeId, {
      id,
      receipts: lines.map((l) => ({ lineId: l.id, accepted: l.quantity, rejected: 0 })),
    })
  })
  return id
}

const stockFingerprint = async (storeId: string) => {
  const [r] = await owner
    .select({
      onHand: sql<number>`coalesce(sum(${inventoryLevel.onHand}), 0)`.mapWith(Number),
      incoming: sql<number>`coalesce(sum(${inventoryLevel.incoming}), 0)`.mapWith(Number),
    })
    .from(inventoryLevel)
    .where(eq(inventoryLevel.storeId, storeId))
  const adjustments = await owner
    .select({ id: inventoryAdjustment.id })
    .from(inventoryAdjustment)
    .where(eq(inventoryAdjustment.storeId, storeId))
  return { ...r, adjustments: adjustments.length }
}

describe('landedCostByVariant', () => {
  it('averages a variant across lines by units, received first, and skips uncosted lines', () => {
    const got = landedCostByVariant([
      { variantId: 'a', quantity: 10, received: 0, landedUnitCostPaise: 100_000 },
      { variantId: 'a', quantity: 20, received: 10, landedUnitCostPaise: 130_000 },
      { variantId: 'b', quantity: 5, received: 0, landedUnitCostPaise: null },
      { variantId: 'c', quantity: 3, received: 0, landedUnitCostPaise: 33_333 },
    ])
    // a: (10 × 1,000 + 10 × 1,300) / 20 = 1,150
    expect(got).toEqual(
      new Map([
        ['a', 115_000],
        ['c', 33_333],
      ]),
    )
  })
})

describe('updatePastOrderCosts', () => {
  it('gives sold lines with no cost or an estimated one the landed cost, and nothing else', async () => {
    const c = await seed('waimers')
    const open = await sell(c.storeId, c.white)
    const cancelled = await sell(c.storeId, c.white)
    const refunded = await sell(c.storeId, c.white)
    const test = await sell(c.storeId, c.white)
    const snapshot = await sell(c.storeId, c.black)
    const otherVariant = await sell(c.storeId, c.pink)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, cancelled.orderId))
    await owner
      .update(order)
      .set({ paymentStatus: 'refunded' })
      .where(eq(order.id, refunded.orderId))
    await owner.update(order).set({ isTest: true }).where(eq(order.id, test.orderId))

    const poId = await receivedOrder(c)
    // Receiving gave white its first cost (₹800), filled as an estimate on every white line.
    expect(await lineOf(open.lineId)).toMatchObject({ costAtSalePaise: 80_000 })
    // A ₹2,000 clearing bill after receipt, by value: ₹100 more a unit → ₹900 landed.
    await withStore(app, c.storeId, (tx) =>
      addPurchaseCharge(tx, c.storeId, {
        purchaseOrderId: poId,
        kind: 'cha_fee',
        amountMinor: 200_000,
        currency: 'INR',
        fxRate: '1',
        gstPaise: 0,
      }),
    )
    const before = await stockFingerprint(c.storeId)
    const cancelledBefore = await lineOf(cancelled.lineId)

    const updated = await withStore(app, c.storeId, (tx) =>
      updatePastOrderCosts(tx, c.storeId, { purchaseOrderId: poId }),
    )

    expect(updated).toBe(1)
    expect(await lineOf(open.lineId)).toMatchObject({
      costAtSalePaise: 90_000,
      costEstimated: true,
    })
    // The cost snapshotted at sale stays; so do cancelled, refunded and test orders.
    expect(await lineOf(snapshot.lineId)).toMatchObject({
      costAtSalePaise: 40_000,
      costEstimated: false,
    })
    expect(await lineOf(cancelled.lineId)).toEqual(cancelledBefore)
    expect(await lineOf(refunded.lineId)).toMatchObject({ costAtSalePaise: 80_000 })
    expect(await lineOf(test.lineId)).toMatchObject({ costAtSalePaise: 80_000 })
    expect(await lineOf(otherVariant.lineId)).toMatchObject({ costAtSalePaise: null })
    // Stock and its log never move.
    expect(await stockFingerprint(c.storeId)).toEqual(before)
  })

  it('follows a later change to the same order, and a second run finds nothing', async () => {
    const c = await seed('waimers')
    const sold = await sell(c.storeId, c.white)
    const poId = await receivedOrder(c)
    const refill = () =>
      withStore(app, c.storeId, (tx) =>
        updatePastOrderCosts(tx, c.storeId, { purchaseOrderId: poId }),
      )
    expect(await refill()).toBe(0)
    expect(await lineOf(sold.lineId)).toMatchObject({ costAtSalePaise: 80_000 })

    await withStore(app, c.storeId, (tx) =>
      addPurchaseCharge(tx, c.storeId, {
        purchaseOrderId: poId,
        kind: 'freight_insurance',
        amountMinor: 400_000,
        currency: 'INR',
        fxRate: '1',
        gstPaise: 0,
      }),
    )
    // ₹4,000 freight by weight over 20 equal units: ₹200 a unit → ₹1,000.
    expect(await refill()).toBe(1)
    expect(await lineOf(sold.lineId)).toMatchObject({
      costAtSalePaise: 100_000,
      costEstimated: true,
    })
    expect(await refill()).toBe(0)
  })

  it('fills a line with no cost and records the purchase order it came from', async () => {
    const c = await seed('waimers')
    const sold = await sell(c.storeId, c.white)
    const poId = await receivedOrder(c)
    // Receiving gave white its first cost: the line is filled and tagged with this order.
    expect(await lineOf(sold.lineId)).toMatchObject({
      costAtSalePaise: 80_000,
      costEstimated: true,
      costPurchaseOrderId: poId,
    })
    // A line still with no cost (e.g. one the first-cost fill could not reach) is filled too.
    await owner
      .update(orderLine)
      .set({ costAtSalePaise: null, costEstimated: false, costPurchaseOrderId: null })
      .where(eq(orderLine.id, sold.lineId))
    expect(
      await withStore(app, c.storeId, (tx) =>
        updatePastOrderCosts(tx, c.storeId, { purchaseOrderId: poId }),
      ),
    ).toBe(1)
    expect(await lineOf(sold.lineId)).toMatchObject({
      costAtSalePaise: 80_000,
      costEstimated: true,
      costPurchaseOrderId: poId,
    })
  })

  it('never moves a cost given by another purchase order or fixed by hand', async () => {
    const c = await seed('waimers')
    const fromA = await sell(c.storeId, c.white)
    const byHand = await sell(c.storeId, c.white)
    const mine = await sell(c.storeId, c.white)
    const shipmentA = await receivedOrder(c)
    // Shipment A costed fromA at ₹1,200; byHand was a 4 Dec SQL refill (estimated, no order).
    await owner
      .update(orderLine)
      .set({ costAtSalePaise: 120_000, costEstimated: true, costPurchaseOrderId: shipmentA })
      .where(eq(orderLine.id, fromA.lineId))
    await owner
      .update(orderLine)
      .set({ costAtSalePaise: 110_000, costEstimated: true, costPurchaseOrderId: null })
      .where(eq(orderLine.id, byHand.lineId))
    await owner
      .update(orderLine)
      .set({ costAtSalePaise: null, costEstimated: false, costPurchaseOrderId: null })
      .where(eq(orderLine.id, mine.lineId))

    // Shipment B arrives at ₹1,500 a unit.
    const shipmentB = await withStore(app, c.storeId, (tx) =>
      savePurchaseOrder(tx, c.storeId, {
        supplierName: 'Shenzhen Mice',
        locationId: c.loc,
        currency: 'INR',
        fxRate: '1',
        markOrdered: true,
        lines: [{ variantId: c.white, quantity: 10, unitPriceMinor: 150_000 }],
      }),
    )
    const refill = () =>
      withStore(app, c.storeId, (tx) =>
        updatePastOrderCosts(tx, c.storeId, { purchaseOrderId: shipmentB }),
      )
    expect(await refill()).toBe(1)
    expect(await lineOf(fromA.lineId)).toMatchObject({
      costAtSalePaise: 120_000,
      costPurchaseOrderId: shipmentA,
    })
    expect(await lineOf(byHand.lineId)).toMatchObject({
      costAtSalePaise: 110_000,
      costPurchaseOrderId: null,
    })
    expect(await lineOf(mine.lineId)).toMatchObject({
      costAtSalePaise: 150_000,
      costEstimated: true,
      costPurchaseOrderId: shipmentB,
    })

    // B's ₹1,000 clearing bill: ₹100 more a unit → only B's own line moves to ₹1,600.
    await withStore(app, c.storeId, (tx) =>
      addPurchaseCharge(tx, c.storeId, {
        purchaseOrderId: shipmentB,
        kind: 'cha_fee',
        amountMinor: 100_000,
        currency: 'INR',
        fxRate: '1',
        gstPaise: 0,
      }),
    )
    expect(await refill()).toBe(1)
    expect(await lineOf(mine.lineId)).toMatchObject({ costAtSalePaise: 160_000 })
    expect(await lineOf(fromA.lineId)).toMatchObject({ costAtSalePaise: 120_000 })
    expect(await lineOf(byHand.lineId)).toMatchObject({ costAtSalePaise: 110_000 })
  })

  it('leaves orders alone for a draft purchase order and for another store', async () => {
    const c = await seed('waimers')
    const other = await seed('other')
    const sold = await sell(c.storeId, c.pink)
    const otherSold = await sell(other.storeId, other.pink)
    const draft = await withStore(app, c.storeId, (tx) =>
      savePurchaseOrder(tx, c.storeId, {
        supplierName: 'Shenzhen Mice',
        locationId: c.loc,
        currency: 'INR',
        fxRate: '1',
        lines: [{ variantId: c.pink, quantity: 5, unitPriceMinor: 60_000 }],
      }),
    )
    const updated = await withStore(app, c.storeId, (tx) =>
      updatePastOrderCosts(tx, c.storeId, { purchaseOrderId: draft }),
    )
    expect(updated).toBe(0)
    expect(await lineOf(sold.lineId)).toMatchObject({ costAtSalePaise: null })
    expect(await lineOf(otherSold.lineId)).toMatchObject({ costAtSalePaise: null })
  })
})

describe('Use this cost on sold orders', () => {
  /** PO #2: 10 white at ₹1,500, ordered (not received). */
  const secondOrder = (c: Ctx) =>
    withStore(app, c.storeId, (tx) =>
      savePurchaseOrder(tx, c.storeId, {
        supplierName: 'Shenzhen Mice',
        locationId: c.loc,
        currency: 'INR',
        fxRate: '1',
        markOrdered: true,
        lines: [{ variantId: c.white, quantity: 10, unitPriceMinor: 150_000 }],
      }),
    )

  it("lists sold lines of the order's products with their cost source, leaving out unsold ones", async () => {
    const c = await seed('waimers')
    const open = await sell(c.storeId, c.white)
    const cancelled = await sell(c.storeId, c.white)
    const refunded = await sell(c.storeId, c.white)
    const test = await sell(c.storeId, c.white)
    const pink = await sell(c.storeId, c.pink)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, cancelled.orderId))
    await owner
      .update(order)
      .set({ paymentStatus: 'refunded' })
      .where(eq(order.id, refunded.orderId))
    await owner.update(order).set({ isTest: true }).where(eq(order.id, test.orderId))
    const first = await receivedOrder(c)
    const second = await secondOrder(c)

    const got = await withStore(app, c.storeId, (tx) =>
      soldLinesForPurchaseOrder(tx, c.storeId, second),
    )
    expect(got.lines.map((l) => l.lineId)).toEqual([open.lineId])
    expect(got.lines[0]).toMatchObject({
      costAtSalePaise: 80_000,
      costPurchaseOrderId: first,
      newCostPaise: 150_000,
      linked: false,
      fulfillmentStatus: 'unfulfilled',
    })
    expect(got.lines.some((l) => l.lineId === pink.lineId)).toBe(false)
    // On the first order the same line shows as already linked.
    const onFirst = await withStore(app, c.storeId, (tx) =>
      soldLinesForPurchaseOrder(tx, c.storeId, first),
    )
    expect(onFirst.lines.find((l) => l.lineId === open.lineId)).toMatchObject({ linked: true })
  })

  it('moves only the chosen lines, and later cost changes follow them', async () => {
    const c = await seed('waimers')
    const chosen = await sell(c.storeId, c.white)
    const left = await sell(c.storeId, c.white)
    const first = await receivedOrder(c)
    const second = await secondOrder(c)
    const before = await stockFingerprint(c.storeId)

    const moved = await withStore(app, c.storeId, (tx) =>
      applyCostToSoldLines(tx, c.storeId, { purchaseOrderId: second, lineIds: [chosen.lineId] }),
    )
    expect(moved).toBe(1)
    expect(await lineOf(chosen.lineId)).toMatchObject({
      costAtSalePaise: 150_000,
      costEstimated: true,
      costPurchaseOrderId: second,
    })
    expect(await lineOf(left.lineId)).toMatchObject({
      costAtSalePaise: 80_000,
      costPurchaseOrderId: first,
    })
    expect(await stockFingerprint(c.storeId)).toEqual(before)

    // A ₹1,000 clearing bill on the second order: ₹100 more a unit, and the box moves the linked line.
    await withStore(app, c.storeId, (tx) =>
      addPurchaseCharge(tx, c.storeId, {
        purchaseOrderId: second,
        kind: 'cha_fee',
        amountMinor: 100_000,
        currency: 'INR',
        fxRate: '1',
        gstPaise: 0,
      }),
    )
    expect(
      await withStore(app, c.storeId, (tx) =>
        updatePastOrderCosts(tx, c.storeId, { purchaseOrderId: second }),
      ),
    ).toBe(1)
    expect(await lineOf(chosen.lineId)).toMatchObject({ costAtSalePaise: 160_000 })
    expect(await lineOf(left.lineId)).toMatchObject({ costAtSalePaise: 80_000 })
  })

  it('refuses lines of other products, other stores, unsold orders and draft purchase orders', async () => {
    const c = await seed('waimers')
    const other = await seed('other')
    const pink = await sell(c.storeId, c.pink)
    const cancelled = await sell(c.storeId, c.white)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, cancelled.orderId))
    const elsewhere = await sell(other.storeId, other.white)
    const second = await secondOrder(c)
    const apply = (lineIds: string[], purchaseOrderId = second) =>
      withStore(app, c.storeId, (tx) =>
        applyCostToSoldLines(tx, c.storeId, { purchaseOrderId, lineIds }),
      )

    await expect(apply([pink.lineId])).rejects.toMatchObject({ code: 'SOLD_LINE_NOT_ALLOWED' })
    await expect(apply([cancelled.lineId])).rejects.toMatchObject({
      code: 'SOLD_LINE_NOT_ALLOWED',
    })
    await expect(apply([elsewhere.lineId])).rejects.toMatchObject({
      code: 'SOLD_LINE_NOT_ALLOWED',
    })
    expect(await lineOf(elsewhere.lineId)).toMatchObject({ costAtSalePaise: null })

    const draft = await withStore(app, c.storeId, (tx) =>
      savePurchaseOrder(tx, c.storeId, {
        supplierName: 'Shenzhen Mice',
        locationId: c.loc,
        currency: 'INR',
        fxRate: '1',
        lines: [{ variantId: c.pink, quantity: 5, unitPriceMinor: 60_000 }],
      }),
    )
    await expect(apply([pink.lineId], draft)).rejects.toMatchObject({ code: 'PO_NOT_COSTED' })
    expect(await lineOf(pink.lineId)).toMatchObject({ costAtSalePaise: null })
  })
})
