/** SOURCE OF TRUTH: order profit service tests — WHAT: profit per order and shipment from landed cost / WHY: guards the money maths */
import {
  address,
  business,
  cart,
  cartLine,
  createDb,
  fulfillmentOrder,
  gstRegistration,
  inventoryLevel,
  order,
  orderLine,
  payment,
  product,
  refund,
  returnRequest,
  returnRequestLine,
  shipment,
  shipmentSharedOrder,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { FakePaymentProvider } from '../providers/payment'
import { createShipmentForOrder } from '../shipping/shipments'
import { convertDraft } from './drafts'
import { placeOrderAndPay } from './place-order'
import { STANDARD_METHOD_FEES } from './profit'
import { feeAverageKey, realFeeAverages } from './profit-fee-averages'
import {
  feeGstClaimable,
  orderProfit,
  profitCosts,
  profitCostsView,
  profitFacts,
  saveProfitCosts,
  setCourierCharge,
} from './profit-service'
import { cancelOrder } from './status'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** A ₹1,180 (18% GST) shirt that cost ₹500 landed, 10 in stock; Razorpay and COD switched on. */
async function seed() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'waimers',
      name: 'Waimers',
      payments: { enabled: ['razorpay', 'cod', 'manual'] },
      apps: { installed: [], settings: { core: { tax: { composition: false } } } },
    })
    .returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'shirt', title: 'Shirt', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p?.id as string,
      title: 'M',
      pricePaise: 118_000,
      costPaise: 50_000,
      weightGrams: 400,
    })
    .returning()
  await owner.insert(inventoryLevel).values({ storeId, variantId: v?.id as string, onHand: 10 })
  return { storeId, variantId: v?.id as string }
}

type Seeded = Awaited<ReturnType<typeof seed>>

const inStore = <T>(t: Seeded, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, t.storeId, (tx) => fn({ storeId: t.storeId, tx }))

async function place(t: Seeded, quantity = 1) {
  const [c] = await owner.insert(cart).values({ storeId: t.storeId }).returning()
  await owner.insert(cartLine).values({
    storeId: t.storeId,
    cartId: c?.id as string,
    variantId: t.variantId,
    quantity,
    unitPricePaise: 118_000,
  })
  // Placed and paid, as checkout does: the capture is what takes money (and a fee).
  return placeOrderAndPay(app, t.storeId, {
    cartId: c?.id as string,
    paymentProvider: new FakePaymentProvider({ mode: 'capture', id: 'razorpay' }),
    // Some cases order the same item twice: the shopper said "Yes, order again".
    orderAgain: true,
    checkout: {
      email: 'a@example.com',
      phone: '9820012345',
      name: 'Aarav',
      address: { line1: '1 Road', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
    },
  })
}

describe('cost at sale', () => {
  it('placing an order snapshots each unit’s cost, so a later cost change does not move it', async () => {
    const t = await seed()
    const placed = await place(t, 2)
    await owner.update(variant).set({ costPaise: 90_000 }).where(eq(variant.id, t.variantId))
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
    expect(line).toMatchObject({ costAtSalePaise: 50_000, costEstimated: false })
  })

  it('converting a draft takes the cost at conversion', async () => {
    const t = await seed()
    const [shipTo] = await owner
      .insert(address)
      .values({
        storeId: t.storeId,
        name: 'Aarav',
        line1: '12 MG Road',
        city: 'Gurugram',
        stateCode: 'HR',
        pincode: '122001',
        phone: '9876543210',
      })
      .returning()
    const [d] = await owner
      .insert(order)
      .values({
        storeId: t.storeId,
        number: 5,
        shippingAddressId: shipTo?.id,
        status: 'draft',
        subtotalPaise: 118_000,
        totalPaise: 118_000,
      })
      .returning()
    await owner.insert(orderLine).values({
      storeId: t.storeId,
      orderId: d?.id as string,
      variantId: t.variantId,
      quantity: 1,
      unitPricePaise: 118_000,
    })
    await owner.update(variant).set({ costPaise: 60_000 }).where(eq(variant.id, t.variantId))
    await inStore(t, (ctx) => convertDraft(ctx, d?.id as string))
    const [line] = await owner
      .select()
      .from(orderLine)
      .where(eq(orderLine.orderId, d?.id as string))
    expect(line?.costAtSalePaise).toBe(60_000)
  })
})

describe('order profit', () => {
  it('takes off goods, the courier’s booking charge and the gateway rate plus GST', async () => {
    const t = await seed()
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        gatewayFees: { razorpay: { percentBps: 200, fixedPaise: 0 } },
        codFee: null,
      }),
    )
    const placed = await place(t)
    const [a] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    expect(a?.shippingAddressId).toBeTruthy()
    // The demo courier charges ₹40 + ₹20 a kilo: ₹60 for this parcel.
    await inStore(t, (ctx) =>
      createShipmentForOrder(ctx, new FakeShippingProvider(), placed.orderId),
    )
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({
      netSalesPaise: 100_000,
      goodsPaise: 50_000,
      courierPaise: 6_000,
      // 2% of ₹1,180 = ₹23.60, and the store has no GSTIN so 18% GST on it is a cost: ₹27.85
      feesPaise: 2_785,
      // One live booking: the default ₹7 message charge.
      messagesPaise: 700,
      profitPaise: 100_000 - 50_000 - 6_000 - 700 - 2_785,
    })
    expect(profit?.flags).toMatchObject({ feeFromRate: true, courierMissing: false })
    expect(profit?.feeSource).toBe('estimated')
  })

  it('a GST-registered store leaves the GST on fees out (it is claimed back)', async () => {
    const t = await seed()
    await owner.update(store).set({ gstin: '06ABCDE1234F1Z5' }).where(eq(store.id, t.storeId))
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        gatewayFees: { razorpay: { percentBps: 200, fixedPaise: 0 } },
        codFee: null,
      }),
    )
    const placed = await place(t)
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.feesPaise).toBe(2_360)
  })

  it('a composition registration cannot claim it back', async () => {
    const t = await seed()
    const [b] = await owner
      .insert(business)
      .values({ storeId: t.storeId, legalName: 'Waimers', pan: 'ABCDE1234F' })
      .returning()
    await owner.insert(gstRegistration).values({
      storeId: t.storeId,
      businessId: b?.id as string,
      gstin: '06ABCDE1234F1Z5',
      registrationType: 'composition',
      isDefault: true,
    })
    await owner.update(store).set({ gstin: '06ABCDE1234F1Z5' }).where(eq(store.id, t.storeId))
    expect(await inStore(t, (ctx) => feeGstClaimable(ctx.tx, t.storeId))).toBe(false)
    await owner.update(gstRegistration).set({ registrationType: 'regular' })
    expect(await inStore(t, (ctx) => feeGstClaimable(ctx.tx, t.storeId))).toBe(true)
  })

  it('the gateway’s own fee wins; until then the rate for how the shopper paid', async () => {
    const t = await seed()
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        methodFees: { upi: { percentBps: 0, fixedPaise: 0 }, credit_card: { percentBps: 300 } },
        gatewayFees: { razorpay: { percentBps: 200, fixedPaise: 0 } },
        codFee: null,
      }),
    )
    const placed = await place(t)
    const setPayment = (values: Partial<typeof payment.$inferInsert>) =>
      owner.update(payment).set(values).where(eq(payment.orderId, placed.orderId))
    const profit = () => inStore(t, (ctx) => orderProfit(ctx, placed.orderId))

    await setPayment({ methodDetail: { kind: 'upi' } })
    expect(await profit()).toMatchObject({ feesPaise: 0, feeSource: 'estimated' })

    await setPayment({ methodDetail: { kind: 'card', cardType: 'credit', network: 'visa' } })
    // 3% of ₹1,180 = ₹35.40, + 18% GST = ₹41.77
    expect((await profit())?.feesPaise).toBe(4_177)

    // Razorpay's own card beats the shared table: 1% of ₹1,180 = ₹11.80, + 18% GST = ₹13.92
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        methodFees: { credit_card: { percentBps: 300 } },
        gatewayMethodFees: { razorpay: { credit_card: { percentBps: 100 } } },
        gatewayFees: { razorpay: { percentBps: 200, fixedPaise: 0 } },
        codFee: null,
      }),
    )
    expect((await profit())?.feesPaise).toBe(1_392)

    await setPayment({ feePaise: 2_785, feeTaxPaise: 425 })
    expect(await profit()).toMatchObject({ feesPaise: 2_785, feeSource: 'actual' })
    expect((await profit())?.flags.feeFromRate).toBe(false)
  })

  it('a courier charge typed by hand replaces the unknown one', async () => {
    const t = await seed()
    const placed = await place(t)
    const [s] = await owner
      .insert(shipment)
      .values({ storeId: t.storeId, orderId: placed.orderId, provider: 'manual', waybill: 'M1' })
      .returning()
    // No charge yet and none on record to Haryana: the default ₹100, estimated.
    const before = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(before?.courierPaise).toBe(10_000)
    expect(before?.flags.courierEstimated).toBe(true)
    await inStore(t, (ctx) =>
      setCourierCharge(ctx, { shipmentId: s?.id as string, chargePaise: 7_500 }),
    )
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit?.courierPaise).toBe(7_500)
    expect(profit?.flags.courierEstimated).toBe(false)
    await expect(
      inStore(t, (ctx) =>
        setCourierCharge(ctx, {
          shipmentId: '0199a000-0000-7000-8000-000000000001',
          chargePaise: 1,
        }),
      ),
    ).rejects.toThrow()
  })

  it('a refund and a cancellation count only what was kept', async () => {
    const t = await seed()
    const placed = await place(t)
    const [pay] = await owner.select().from(payment).where(eq(payment.orderId, placed.orderId))
    await owner.insert(refund).values({
      storeId: t.storeId,
      orderId: placed.orderId,
      paymentId: pay?.id as string,
      amountPaise: 59_000,
      status: 'processed',
    })
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    expect(facts).toMatchObject({ refundedPaise: 59_000, collectedPaise: null })
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.netSalesPaise).toBe(
      50_000,
    )

    const second = await place(t)
    await inStore(t, (ctx) => cancelOrder(ctx, second.orderId, { notifyCustomer: false }))
    const [cancelled] = await inStore(t, (ctx) => profitFacts(ctx.tx, [second.orderId]))
    expect(cancelled?.collectedPaise).toBe(118_000)
  })

  it('an order paid for more than its total (edited down) takes the refund off what was paid', async () => {
    const t = await seed()
    const placed = await place(t)
    const [pay] = await owner.select().from(payment).where(eq(payment.orderId, placed.orderId))
    // Paid ₹1,500, then the order was edited down to ₹1,180 and the ₹320 difference refunded.
    await owner
      .update(payment)
      .set({ amountPaise: 150_000 })
      .where(eq(payment.id, pay?.id as string))
    await owner.insert(refund).values({
      storeId: t.storeId,
      orderId: placed.orderId,
      paymentId: pay?.id as string,
      amountPaise: 32_000,
      status: 'processed',
    })
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    expect(facts).toMatchObject({ refundedPaise: 32_000, collectedPaise: 150_000 })
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.netSalesPaise).toBe(
      100_000,
    )
  })
})

describe('orders that saved no GST', () => {
  it('an Indian order with no GST saved has it worked out from the product rate', async () => {
    const t = await seed()
    const placed = await place(t)
    // As a Shopify import or an order from before Charge GST: no GST saved, line rate 0.
    await owner.update(order).set({ taxPaise: 0 }).where(eq(order.id, placed.orderId))
    await owner
      .update(orderLine)
      .set({ gstRatePercent: 0 })
      .where(eq(orderLine.orderId, placed.orderId))
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    // ₹1,180 at the store's 18%: ₹180 inside.
    expect(facts).toMatchObject({ taxPaise: 18_000, gstEstimated: true })
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit?.netSalesPaise).toBe(100_000)
    expect(profit?.flags.gstEstimated).toBe(true)
  })

  it('a product rate wins over the store default', async () => {
    const t = await seed()
    await owner.update(variant).set({ gstRatePercent: 5 }).where(eq(variant.id, t.variantId))
    const placed = await place(t)
    await owner.update(order).set({ taxPaise: 0 }).where(eq(order.id, placed.orderId))
    await owner
      .update(orderLine)
      .set({ gstRatePercent: null })
      .where(eq(orderLine.orderId, placed.orderId))
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    // ₹1,180 at 5%: ₹56.19 inside.
    expect(facts).toMatchObject({ taxPaise: 5_619, gstEstimated: true })
  })

  it('an export keeps no GST, and a saved GST is left as it is', async () => {
    const t = await seed()
    const exported = await place(t)
    await owner
      .update(order)
      .set({ taxPaise: 0, taxRegime: 'export_lut' })
      .where(eq(order.id, exported.orderId))
    const saved = await place(t)
    const [a, b] = await inStore(t, (ctx) => profitFacts(ctx.tx, [exported.orderId, saved.orderId]))
    expect(a).toMatchObject({ taxPaise: 0, gstEstimated: false })
    expect(b).toMatchObject({ taxPaise: 18_000, gstEstimated: false })
  })
})

describe('goods on cancelled orders', () => {
  it('a cancelled order that never shipped counts no goods, but still its fee', async () => {
    const t = await seed()
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        gatewayFees: { razorpay: { percentBps: 200, fixedPaise: 0 } },
        codFee: null,
      }),
    )
    const placed = await place(t, 2)
    await inStore(t, (ctx) => cancelOrder(ctx, placed.orderId, { notifyCustomer: false }))
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    expect(facts?.lines[0]?.restockedQuantity).toBe(2)
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit?.goodsPaise).toBe(0)
    expect(profit?.feesPaise).toBeGreaterThan(0)
  })

  it('a cancelled order that shipped still counts its goods', async () => {
    const t = await seed()
    const placed = await place(t, 2)
    await owner
      .insert(shipment)
      .values({ storeId: t.storeId, orderId: placed.orderId, provider: 'manual', waybill: 'C1' })
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, placed.orderId))
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    expect(facts?.lines[0]?.restockedQuantity).toBe(0)
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.goodsPaise).toBe(100_000)
  })

  it('a cancelled order whose only booking was cancelled counts no goods', async () => {
    const t = await seed()
    const placed = await place(t, 2)
    await owner.insert(shipment).values({
      storeId: t.storeId,
      orderId: placed.orderId,
      provider: 'manual',
      waybill: 'C2',
      status: 'cancelled',
    })
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, placed.orderId))
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    expect(facts?.lines[0]?.restockedQuantity).toBe(2)
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.goodsPaise).toBe(0)
  })

  it('a shared box counts as shipped only while its booking is not cancelled', async () => {
    const t = await seed()
    const host = await place(t, 1)
    const extra = await place(t, 2)
    const [box] = await owner
      .insert(shipment)
      .values({ storeId: t.storeId, orderId: host.orderId, provider: 'manual', waybill: 'S1' })
      .returning({ id: shipment.id })
    await owner
      .insert(shipmentSharedOrder)
      .values({ storeId: t.storeId, shipmentId: box?.id as string, orderId: extra.orderId })
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, extra.orderId))
    const goods = async () =>
      (await inStore(t, (ctx) => orderProfit(ctx, extra.orderId)))?.goodsPaise
    expect(await goods()).toBe(100_000)
    await owner
      .update(shipment)
      .set({ status: 'cancelled' })
      .where(eq(shipment.id, box?.id as string))
    expect(await goods()).toBe(0)
  })

  it('an open order counts its goods', async () => {
    const t = await seed()
    const placed = await place(t, 2)
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.goodsPaise).toBe(100_000)
  })
})

describe('shipped, then refunded (#2367)', () => {
  /** Shipped outside the app (a Shopify import fulfilled there), then cancelled and refunded by hand. */
  async function shippedThenRefunded(t: Seeded) {
    const placed = await place(t)
    await owner
      .update(order)
      .set({ status: 'cancelled', paymentStatus: 'refunded', fulfillmentStatus: 'shipped' })
      .where(eq(order.id, placed.orderId))
    await owner
      .update(orderLine)
      .set({ fulfilledQuantity: 1 })
      .where(eq(orderLine.orderId, placed.orderId))
    return placed
  }

  it('no sales, the unit that did not come back to stock, delivery and the kept fee', async () => {
    const t = await seed()
    const placed = await shippedThenRefunded(t)
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ netSalesPaise: 0, goodsPaise: 50_000, courierPaise: 10_000 })
    expect(profit?.flags.courierEstimated).toBe(true)
    expect(profit?.profitPaise).toBe(
      -50_000 - 10_000 - (profit?.packingPaise ?? 0) - (profit?.feesPaise ?? 0),
    )
  })

  it('a unit the return put back in stock is no goods cost', async () => {
    const t = await seed()
    const placed = await shippedThenRefunded(t)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
    const [rr] = await owner
      .insert(returnRequest)
      .values({ storeId: t.storeId, orderId: placed.orderId, number: 1, status: 'received' })
      .returning({ id: returnRequest.id })
    await owner.insert(returnRequestLine).values({
      storeId: t.storeId,
      returnRequestId: rr?.id as string,
      orderLineId: line?.id as string,
      quantity: 1,
      restockedQuantity: 1,
    })
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ netSalesPaise: 0, goodsPaise: 0, courierPaise: 10_000 })
  })

  it('an imported order still marked unfulfilled was cancelled before shipping', async () => {
    const t = await seed()
    const placed = await place(t)
    await owner
      .update(order)
      .set({ status: 'cancelled', paymentStatus: 'refunded', fulfillmentStatus: 'unfulfilled' })
      .where(eq(order.id, placed.orderId))
    // Shopify imports fill fulfilled quantities even on orders that never shipped.
    await owner
      .update(orderLine)
      .set({ fulfilledQuantity: 1 })
      .where(eq(orderLine.orderId, placed.orderId))
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ netSalesPaise: 0, goodsPaise: 0, courierPaise: 0 })
  })

  it('a cancelled order packed in part counts only the units that went out', async () => {
    const t = await seed()
    const placed = await place(t, 2)
    await owner
      .insert(shipment)
      .values({ storeId: t.storeId, orderId: placed.orderId, provider: 'manual', waybill: 'P1' })
    await owner
      .update(orderLine)
      .set({ fulfilledQuantity: 1 })
      .where(eq(orderLine.orderId, placed.orderId))
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, placed.orderId))
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.goodsPaise).toBe(50_000)
  })

  it('what Shopify refunded before the import comes off net sales', async () => {
    const t = await seed()
    const placed = await place(t)
    await owner
      .update(order)
      .set({ importMeta: { name: '#1', refundedPaise: 59_000 } })
      .where(eq(order.id, placed.orderId))
    const [facts] = await inStore(t, (ctx) => profitFacts(ctx.tx, [placed.orderId]))
    expect(facts?.refundedPaise).toBe(59_000)
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.netSalesPaise).toBe(
      50_000,
    )
  })
})

describe('packing and delivery estimates', () => {
  const boxes = (costPaise: number | null) => ({
    boxPresets: [
      {
        id: 'mailer',
        name: 'Poly mailer',
        lengthCm: 30,
        widthCm: 25,
        heightCm: 2,
        weightGrams: 20,
        isDefault: true,
        costPaise,
      },
    ],
  })

  it('an unbooked order counts its box now and ₹100 delivery, both estimated', async () => {
    const t = await seed()
    await owner
      .update(store)
      .set({ shipping: boxes(800) })
      .where(eq(store.id, t.storeId))
    const placed = await place(t)
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ packingPaise: 800, courierPaise: 10_000, estimated: true })
    expect(profit?.flags).toMatchObject({ packingEstimated: true, courierEstimated: true })
  })

  it('booking snapshots the box cost, so a later price change leaves the order alone', async () => {
    const t = await seed()
    await owner
      .update(store)
      .set({ shipping: boxes(800) })
      .where(eq(store.id, t.storeId))
    const placed = await place(t)
    const [booked] = await inStore(t, async (ctx) => [
      await createShipmentForOrder(ctx, new FakeShippingProvider(), placed.orderId),
    ])
    expect(booked).toMatchObject({ packingCostPaise: 800, boxPresetId: 'mailer' })
    await owner
      .update(store)
      .set({ shipping: boxes(3_000) })
      .where(eq(store.id, t.storeId))
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ packingPaise: 800, courierPaise: 6_000 })
    expect(profit?.flags).toMatchObject({ packingEstimated: false, courierEstimated: false })
  })

  it('the insurance a consignment was booked with comes off, before its GST', async () => {
    const t = await seed()
    const placed = await place(t)
    await owner.insert(shipment).values({
      storeId: t.storeId,
      orderId: placed.orderId,
      provider: 'delhivery',
      waybill: 'INS1',
      courierChargePaise: 4_437,
      insured: true,
      // Stored as the drawer priced it, 18% GST included.
      insurancePaise: 4_393,
    })
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ courierPaise: 4_437, insurancePaise: 3_723 })
    const plain = await place(t)
    const without = await inStore(t, (ctx) => orderProfit(ctx, plain.orderId))
    expect(without?.insurancePaise).toBe(0)
  })

  it('each live consignment costs the message charge; a cancelled one does not', async () => {
    const t = await seed()
    // Not booked yet: no tracking message has gone out.
    const fresh = await place(t)
    expect((await inStore(t, (ctx) => orderProfit(ctx, fresh.orderId)))?.messagesPaise).toBe(0)

    const placed = await place(t)
    // Both bookings belong to the order's parcel, as booking it (and re-booking after a cancel) does.
    const [parcel] = await owner
      .select({ id: fulfillmentOrder.id })
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, placed.orderId))
    expect(parcel).toBeTruthy()
    await owner.insert(shipment).values([
      {
        storeId: t.storeId,
        orderId: placed.orderId,
        fulfillmentOrderId: parcel?.id ?? null,
        provider: 'delhivery',
        waybill: 'MSG1',
        status: 'cancelled',
        courierChargePaise: 6_000,
      },
      {
        storeId: t.storeId,
        orderId: placed.orderId,
        provider: 'delhivery',
        fulfillmentOrderId: parcel?.id ?? null,
        waybill: 'MSG2',
        courierChargePaise: 6_000,
      },
    ])
    // The default ₹7, once: the cancelled booking is skipped like its courier charge.
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ courierPaise: 6_000, messagesPaise: 700 })

    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, { gatewayFees: {}, messagePerShipmentPaise: 1_000 }),
    )
    const custom = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(custom?.messagesPaise).toBe(1_000)
    expect(custom?.profitPaise).toBe((profit?.profitPaise ?? 0) - 300)
  })

  it('delivery is estimated at the highest real charge to the same state in 60 days', async () => {
    const t = await seed()
    const first = await place(t)
    await owner.insert(shipment).values({
      storeId: t.storeId,
      orderId: first.orderId,
      provider: 'manual',
      waybill: 'H1',
      courierChargePaise: 9_000,
    })
    const second = await place(t)
    const profit = await inStore(t, (ctx) => orderProfit(ctx, second.orderId))
    expect(profit?.courierPaise).toBe(9_000)
    expect(profit?.flags.courierEstimated).toBe(true)
    // No box set up: packing counts nothing and says so.
    expect(profit?.flags.packingMissing).toBe(true)
  })

  it('an order cancelled before packing gets no packing or delivery', async () => {
    const t = await seed()
    await owner
      .update(store)
      .set({ shipping: boxes(800) })
      .where(eq(store.id, t.storeId))
    const placed = await place(t)
    await inStore(t, (ctx) => cancelOrder(ctx, placed.orderId, { notifyCustomer: false }))
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ packingPaise: 0, courierPaise: 0, estimated: false })
  })
})

describe('Costs for profit settings', () => {
  it('lists the gateways that need a rate and saves without touching other settings', async () => {
    const t = await seed()
    const view = await inStore(t, (ctx) => profitCostsView(ctx.tx, t.storeId))
    expect(view.gateways).toEqual(['razorpay'])
    expect(view.codOn).toBe(true)
    expect(view.methodRatesOn).toBe(true)
    expect(view.feeTables).toEqual(['razorpay'])
    expect(view.costs.gatewayMethodFees).toEqual({})
    expect(view.gstClaimable).toBe(false)
    expect(view.costs.methodFees).toEqual(STANDARD_METHOD_FEES)
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        gatewayFees: {},
        codFee: { percentBps: 150, fixedPaise: 2_500 },
      }),
    )
    expect((await inStore(t, (ctx) => profitCosts(ctx.tx, t.storeId))).codFee).toEqual({
      percentBps: 150,
      fixedPaise: 2_500,
    })
    const cards = {
      razorpay: { upi: { percentBps: 165, fixedPaise: 0 } },
      snapmint: { all: { percentBps: 400, fixedPaise: 0 } },
    }
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, { gatewayMethodFees: cards, gatewayFees: {} }),
    )
    expect((await inStore(t, (ctx) => profitCosts(ctx.tx, t.storeId))).gatewayMethodFees).toEqual(
      cards,
    )
    const [s] = await owner.select().from(store).where(eq(store.id, t.storeId))
    expect(
      (s?.apps as { settings?: { core?: { tax?: unknown } } } | undefined)?.settings?.core?.tax,
    ).toEqual({
      composition: false,
    })
    await expect(
      inStore(t, (ctx) =>
        saveProfitCosts(ctx.tx, t.storeId, { gatewayFees: {}, codFee: { percentBps: 20_000 } }),
      ),
    ).rejects.toThrow()
  })
})

describe('real fee averages (Costs for profit)', () => {
  it('sorts a payment into its gateway card row', () => {
    expect(feeAverageKey('razorpay', { kind: 'upi' })).toEqual({
      gateway: 'razorpay',
      rateId: 'upi',
    })
    // Razorpay UPI QR shares Razorpay's card.
    expect(feeAverageKey('razorpay_upi', { kind: 'upi' })).toEqual({
      gateway: 'razorpay',
      rateId: 'upi',
    })
    // Unknown way of paying: the gateway's own last row.
    expect(feeAverageKey('razorpay', null)).toEqual({ gateway: 'razorpay', rateId: 'other' })
    // PhonePe's card has no net banking row.
    expect(feeAverageKey('phonepe', { kind: 'netbanking' })).toEqual({
      gateway: 'phonepe',
      rateId: 'other',
    })
    expect(feeAverageKey('snapmint', { kind: 'emi' })).toEqual({
      gateway: 'snapmint',
      rateId: 'all',
    })
    expect(feeAverageKey('decentro', { kind: 'upi' })).toEqual({
      gateway: 'decentro',
      rateId: 'other',
    })
  })

  it('sums the last 30 days of reported fees before GST, by gateway and way of paying', async () => {
    const t = await seed()
    const a = await place(t)
    const b = await place(t)
    const c = await place(t)
    const d = await place(t)
    const set = (orderId: string, values: Partial<typeof payment.$inferInsert>) =>
      owner.update(payment).set(values).where(eq(payment.orderId, orderId))
    // Two UPI payments of ₹1,180: fees ₹23.60 + ₹14.16 before GST.
    await set(a.orderId, { methodDetail: { kind: 'upi' }, feePaise: 2_785, feeTaxPaise: 425 })
    // No GST split saved: 18% GST taken out of ₹16.71 leaves ₹14.16.
    await set(b.orderId, { methodDetail: { kind: 'upi' }, feePaise: 1_671, feeTaxPaise: null })
    // No reported fee yet: left out.
    await set(c.orderId, { methodDetail: { kind: 'card', cardType: 'credit' } })
    // Older than 30 days: left out.
    await set(d.orderId, {
      methodDetail: { kind: 'upi' },
      feePaise: 9_999,
      feeTaxPaise: 0,
      createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
    })
    const view = await inStore(t, (ctx) => profitCostsView(ctx.tx, t.storeId))
    expect(view.realFees).toEqual([
      {
        gateway: 'razorpay',
        rateId: 'upi',
        payments: 2,
        amountPaise: 236_000,
        feeBeforeGstPaise: 2_360 + 1_416,
      },
    ])
    // Another store's payments never count.
    const other = await inStore(t, (ctx) => realFeeAverages(ctx.tx, crypto.randomUUID()))
    expect(other).toEqual([])
  })

  it('lists switched-off gateways that still have saved rates', async () => {
    const t = await seed()
    await inStore(t, (ctx) =>
      saveProfitCosts(ctx.tx, t.storeId, {
        gatewayFees: { decentro: { percentBps: 100, fixedPaise: 0 } },
        gatewayMethodFees: { cashfree: { upi: { percentBps: 150, fixedPaise: 0 } } },
      }),
    )
    const view = await inStore(t, (ctx) => profitCostsView(ctx.tx, t.storeId))
    expect(view.otherGateways).toEqual(['cashfree', 'decentro'])
  })
})

describe('delivery abroad (order #2575)', () => {
  /** Sends a placed order to the UK and, when given, saves ShipGlobal's quote as checkout does. */
  async function abroad(orderId: string, courierCostPaise?: number) {
    const [o] = await owner
      .select({ addressId: order.shippingAddressId })
      .from(order)
      .where(eq(order.id, orderId))
    await owner
      .update(address)
      .set({ country: 'GB', stateCode: 'ENG', pincode: 'BD9 4LT', province: 'England' })
      .where(eq(address.id, o?.addressId as string))
    await owner
      .update(order)
      .set({
        shipping: {
          rateId: 'abroad~premium',
          rateName: 'ShipGlobal Premium',
          zoneId: 'world',
          zoneName: 'World',
          listPricePaise: 450_000,
          pricePaise: 450_000,
          codSurchargePaise: null,
          minTransitDays: 5,
          maxTransitDays: 8,
          ...(courierCostPaise
            ? {
                courier: {
                  appId: 'shipglobal',
                  serviceId: 'premium',
                  serviceLabel: 'ShipGlobal Premium',
                  carrier: null,
                  courierCostPaise,
                  handlingFeePaise: 46_000,
                },
              }
            : {}),
        },
      })
      .where(eq(order.id, orderId))
  }

  it('not booked: the ShipGlobal quote the shopper paid for, not the ₹100 default', async () => {
    const t = await seed()
    const placed = await place(t)
    await abroad(placed.orderId, 404_000)
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ courierPaise: 404_000, estimated: true })
    expect(profit?.flags).toMatchObject({ courierEstimated: true, courierDefaultAbroad: false })
  })

  it('booked with ShipGlobal and no charge yet: still the quote; the real charge wins', async () => {
    const t = await seed()
    const placed = await place(t)
    await abroad(placed.orderId, 404_000)
    const [s] = await owner
      .insert(shipment)
      .values({
        storeId: t.storeId,
        orderId: placed.orderId,
        provider: 'shipglobal',
        waybill: 'SG1',
      })
      .returning()
    expect((await inStore(t, (ctx) => orderProfit(ctx, placed.orderId)))?.courierPaise).toBe(
      404_000,
    )
    await owner
      .update(shipment)
      .set({ courierChargePaise: 398_500 })
      .where(eq(shipment.id, s?.id as string))
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ courierPaise: 398_500 })
    expect(profit?.flags.courierEstimated).toBe(false)
  })

  it('no quote: the last real charge to that country; nothing to go by is flagged', async () => {
    const t = await seed()
    const lone = await place(t)
    await abroad(lone.orderId)
    const before = await inStore(t, (ctx) => orderProfit(ctx, lone.orderId))
    expect(before).toMatchObject({ courierPaise: 10_000 })
    expect(before?.flags.courierDefaultAbroad).toBe(true)

    const shipped = await place(t)
    await abroad(shipped.orderId)
    await owner.insert(shipment).values({
      storeId: t.storeId,
      orderId: shipped.orderId,
      provider: 'shipglobal',
      waybill: 'SG2',
      courierChargePaise: 412_000,
    })
    const after = await inStore(t, (ctx) => orderProfit(ctx, lone.orderId))
    expect(after).toMatchObject({ courierPaise: 412_000 })
    expect(after?.flags.courierDefaultAbroad).toBe(false)
    // An Indian order is untouched by charges abroad: still the ₹100 default, not flagged.
    const home = await place(t)
    const domestic = await inStore(t, (ctx) => orderProfit(ctx, home.orderId))
    expect(domestic).toMatchObject({ courierPaise: 10_000 })
    expect(domestic?.flags.courierDefaultAbroad).toBe(false)
  })
})

describe('an order placed on backup whose courier answered late (order #2599)', () => {
  /** Saves the order as checkout does on backup: no route, with or without a late quote. */
  async function onBackup(orderId: string, latePaise?: number) {
    await owner
      .update(order)
      .set({
        shipping: {
          rateId: 'std',
          rateName: 'Standard',
          zoneId: 'z',
          zoneName: 'India',
          listPricePaise: 4_900,
          pricePaise: 4_900,
          codSurchargePaise: null,
          minTransitDays: null,
          maxTransitDays: null,
          delivery: {
            optionId: 'std',
            optionName: 'Standard',
            route: null,
            pickedBy: 'backup',
            insured: false,
            insurancePaise: null,
            markupPaise: 0,
            courierCostPaise: null,
            promisedEarliest: null,
            promisedLatest: null,
            quoteSource: 'backup',
            ...(latePaise ? { lateQuote: { courierCostPaise: latePaise } } : {}),
          },
        },
      })
      .where(eq(order.id, orderId))
  }

  it('counts the late price, not the fallback, until the real charge is known', async () => {
    const t = await seed()
    const placed = await place(t)
    await onBackup(placed.orderId, 5_914)
    const before = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(before).toMatchObject({ courierPaise: 5_914, estimated: true })
    await owner.insert(shipment).values({
      storeId: t.storeId,
      orderId: placed.orderId,
      provider: 'delhivery',
      waybill: 'LATE1',
      courierChargePaise: 6_300,
    })
    const after = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(after).toMatchObject({ courierPaise: 6_300 })
  })

  it('keeps the fallback when no courier answered', async () => {
    const t = await seed()
    const placed = await place(t)
    await onBackup(placed.orderId)
    const profit = await inStore(t, (ctx) => orderProfit(ctx, placed.orderId))
    expect(profit).toMatchObject({ courierPaise: 10_000 })
  })
})
