/** SOURCE OF TRUTH: profitFacts, orderProfit, setCourierCharge, saveProfitCosts, feeGstClaimable
 * WHAT:  Loads what PROFIT_FORMULA (order/profit.ts) needs for a set of orders, in a few
 *        queries, and the two writes profit depends on (a courier charge typed by hand, the
 *        store's fee rates).
 * WHY:   The order page needs one order's profit; the Profit reports need hundreds at once.
 *        Both read the same facts so the card and the report always agree.
 * WHERE: `orders.profit`, `orders.setCourierCharge`, `profitCosts.*`; api reports/profit.ts.
 *        An Indian order that saved no GST (Shopify imports, orders from before Charge GST) gets
 *        the GST inside its price worked out here (estimatedGst), so the card and reports agree.
 */

import {
  gstRegistration,
  order,
  orderLine,
  orderReplacement,
  payment,
  product,
  refund,
  returnRequest,
  returnRequestLine,
  type StoreTx,
  shipment,
  shipmentSharedOrder,
  store,
  variant,
} from '@commerce/db'
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { lockStoreApps } from '../apps/locked'
import { effectiveGstRatePercent } from '../catalog/effective-tax'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { baseProviderId } from '../payments/modes'
import { parsePaymentSettings } from '../payments/settings'
import { parseStoreTax } from '../tax/settings'
import {
  computeOrderProfit,
  estimatedGst,
  FEE_FREE_METHODS,
  FEE_TABLE_GATEWAYS,
  feeTableOf,
  NO_STORE_GST,
  type OrderProfit,
  type ProfitCostSettings,
  ProfitCostSettingsSchema,
  type ProfitInput,
  parseMethodDetail,
  parseProfitCosts,
  refundedOnRecord,
  type StoreGstRates,
  unitsBackInStock,
  withProfitCosts,
} from './profit'
import { realFeeAverages } from './profit-fee-averages'
import { orderParcelCosts } from './profit-parcels'

/** One order line as profit by product needs it. */
export type ProfitFactLine = ProfitInput['lines'][number] & {
  orderLineId: string
  variantId: string
  grossPaise: number
}

/** Everything about one order that PROFIT_FORMULA reads, before the store's fee rates. */
export type ProfitFacts = Omit<ProfitInput, 'costs' | 'lines'> & {
  orderId: string
  placedAt: Date
  lines: ProfitFactLine[]
}

/** Payment rows that took money (a later full refund keeps the gateway's fee). */
const TOOK_MONEY = ['captured', 'refunded'] as const
const CHUNK = 500

/** Facts for these orders, in the order given; missing ids are left out. Reads under RLS. */
export async function profitFacts(
  tx: StoreTx,
  orderIds: readonly string[],
): Promise<ProfitFacts[]> {
  const out: ProfitFacts[] = []
  for (let i = 0; i < orderIds.length; i += CHUNK) {
    out.push(...(await factsFor(tx, orderIds.slice(i, i + CHUNK))))
  }
  return out
}

/**
 * The store can claim back the GST gateways and couriers charge on their fees: it holds a
 * regular (not composition) GST registration that is not cancelled, or, from before
 * registrations, a GSTIN on the store.
 */
export async function feeGstClaimable(tx: StoreTx, storeId: string): Promise<boolean> {
  const regs = await tx
    .select({ type: gstRegistration.registrationType })
    .from(gstRegistration)
    .where(and(eq(gstRegistration.storeId, storeId), isNull(gstRegistration.cancelledAt)))
  if (regs.length > 0) return regs.some((r) => r.type === 'regular')
  const [s] = await tx.select({ gstin: store.gstin }).from(store).where(eq(store.id, storeId))
  return Boolean(s?.gstin)
}

/** An Indian order that saved no GST although its prices had GST inside. Exports keep none. */
const savedNoGst = (o: { taxRegime: string; taxPaise: number; totalPaise: number }): boolean =>
  o.taxRegime === 'domestic_gst' && o.taxPaise <= 0 && o.totalPaise > 0

async function storeGstRates(tx: StoreTx, storeId: string): Promise<StoreGstRates> {
  const [s] = await tx
    .select({ rate: store.gstRatePercent, apps: store.apps })
    .from(store)
    .where(eq(store.id, storeId))
  if (!s) return NO_STORE_GST
  return { ratePercent: s.rate ?? 18, composition: parseStoreTax(s.apps).composition }
}

async function factsFor(tx: StoreTx, ids: string[]): Promise<ProfitFacts[]> {
  if (ids.length === 0) return []
  const orders = await tx
    .select({
      id: order.id,
      storeId: order.storeId,
      status: order.status,
      shippingAddressId: order.shippingAddressId,
      shipping: order.shipping,
      placedAt: order.placedAt,
      totalPaise: order.totalPaise,
      taxPaise: order.taxPaise,
      taxRegime: order.taxRegime,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      carriedOverPaise: order.carriedOverPaise,
      supplierCreditPaise: orderReplacement.supplierCreditPaise,
      importedRefundPaise: sql<number | null>`(${order.importMeta} ->> 'refundedPaise')::int`,
    })
    .from(order)
    .leftJoin(orderReplacement, eq(orderReplacement.orderId, order.id))
    .where(inArray(order.id, ids))
  const lines = await tx
    .select({
      id: orderLine.id,
      orderId: orderLine.orderId,
      variantId: orderLine.variantId,
      quantity: orderLine.quantity,
      fulfilledQuantity: orderLine.fulfilledQuantity,
      unitPricePaise: orderLine.unitPricePaise,
      costAtSalePaise: orderLine.costAtSalePaise,
      costEstimated: orderLine.costEstimated,
      giftCard: orderLine.giftCard,
      lineGstRate: orderLine.gstRatePercent,
      taxable: variant.taxable,
      productGstRate: effectiveGstRatePercent,
      boxPresetId: variant.boxPresetId,
    })
    .from(orderLine)
    .leftJoin(variant, eq(variant.id, orderLine.variantId))
    .leftJoin(product, eq(product.id, variant.productId))
    .where(inArray(orderLine.orderId, ids))
  const restocked = await tx
    .select({
      orderLineId: returnRequestLine.orderLineId,
      units: sql<number>`sum(${returnRequestLine.restockedQuantity})::int`,
    })
    .from(returnRequestLine)
    .innerJoin(returnRequest, eq(returnRequest.id, returnRequestLine.returnRequestId))
    .where(inArray(returnRequest.orderId, ids))
    .groupBy(returnRequestLine.orderLineId)
  const refunds = await tx
    .select({
      orderId: refund.orderId,
      paise: sql<number>`sum(${refund.amountPaise})::int`,
    })
    .from(refund)
    .where(and(inArray(refund.orderId, ids), ne(refund.status, 'failed')))
    .groupBy(refund.orderId)
  // Shipped: any consignment that is not a cancelled booking, its own or a box shared with
  // another order; or, with no consignment booked here at all, the order says it went out (a
  // Shopify import, fulfilled there). A cancelled order that never shipped let no goods leave.
  const boxes = await tx
    .select({ orderId: shipment.orderId, status: shipment.status })
    .from(shipment)
    .where(inArray(shipment.orderId, ids))
  const sharedBoxes = await tx
    .select({ orderId: shipmentSharedOrder.orderId, status: shipment.status })
    .from(shipmentSharedOrder)
    .innerJoin(shipment, eq(shipment.id, shipmentSharedOrder.shipmentId))
    .where(inArray(shipmentSharedOrder.orderId, ids))
  const allBoxes = [...boxes, ...sharedBoxes]
  const booked = new Set(allBoxes.map((r) => r.orderId))
  const shipped = new Set([
    ...allBoxes.filter((r) => r.status !== 'cancelled').map((r) => r.orderId),
    ...orders
      .filter((o) => !booked.has(o.id) && o.fulfillmentStatus !== 'unfulfilled')
      .map((o) => o.id),
  ])
  const parcelsOf = await orderParcelCosts(
    tx,
    orders.map((o) => ({ ...o, shippedOut: shipped.has(o.id) })),
    lines,
  )
  const payments = await tx
    .select({
      orderId: payment.orderId,
      provider: payment.provider,
      amountPaise: payment.amountPaise,
      feePaise: payment.feePaise,
      feeTaxPaise: payment.feeTaxPaise,
      methodDetail: payment.methodDetail,
      currency: payment.currency,
      settledBasePaise: payment.settledBasePaise,
    })
    .from(payment)
    .where(and(inArray(payment.orderId, ids), inArray(payment.status, [...TOOK_MONEY])))
  const rtos = await tx
    .select({ orderId: returnRequest.orderId, courierCostPaise: returnRequest.courierCostPaise })
    .from(returnRequest)
    .where(and(inArray(returnRequest.orderId, ids), eq(returnRequest.kind, 'rto')))
  const storeId = orders[0]?.storeId
  const claimable = storeId ? await feeGstClaimable(tx, storeId) : false
  const gstRates = orders.some(savedNoGst) && storeId ? await storeGstRates(tx, storeId) : null
  const restockedOf = new Map(restocked.map((r) => [r.orderLineId, r.units]))
  const refundedOf = new Map(refunds.map((r) => [r.orderId, r.paise]))

  return ids.flatMap((id) => {
    const o = orders.find((x) => x.id === id)
    if (!o) return []
    const paid = payments.filter((p) => p.orderId === id)
    const returned = rtos.filter((r) => r.orderId === id)
    // Cancelled or sent back undelivered: it will not be paid in full, so count what was taken.
    const notCompleting = o.status === 'cancelled' || returned.length > 0
    // Paid for more than the total (edited down after payment): refunds of the difference come
    // off what was taken, not the lower total (PROFIT_FORMULA, net sales).
    const taken = paid.reduce((n, p) => n + p.amountPaise, 0)
    const ownLines = lines.filter((l) => l.orderId === id)
    // Units that went out, per line: the fulfilled quantities, or every unit when none is on
    // record (booked before quantities were kept).
    const fulfilledKnown = ownLines.some((l) => l.fulfilledQuantity > 0)
    const gstGuess = savedNoGst(o)
      ? estimatedGst(o.totalPaise, ownLines, gstRates ?? NO_STORE_GST)
      : null
    return [
      {
        orderId: id,
        placedAt: o.placedAt,
        totalPaise: o.totalPaise,
        taxPaise: gstGuess ?? o.taxPaise,
        gstEstimated: gstGuess !== null,
        refundedPaise: refundedOnRecord({
          refundRowsPaise: refundedOf.get(id) ?? 0,
          importedRefundPaise: o.importedRefundPaise,
          fullyRefunded: o.paymentStatus === 'refunded',
          takenPaise: taken,
        }),
        collectedPaise: notCompleting || taken > o.totalPaise ? taken : null,
        lines: ownLines.map((l) => ({
          orderLineId: l.id,
          variantId: l.variantId,
          grossPaise: l.quantity * l.unitPricePaise,
          quantity: l.quantity,
          restockedQuantity: unitsBackInStock({
            quantity: l.quantity,
            returnedToStock: restockedOf.get(l.id) ?? 0,
            cancelled: o.status === 'cancelled',
            shipped: shipped.has(id),
            shippedUnits: fulfilledKnown ? l.fulfilledQuantity : l.quantity,
          }),
          costAtSalePaise: l.costAtSalePaise,
          costEstimated: l.costEstimated,
          giftCard: l.giftCard,
        })),
        parcels: parcelsOf.get(id) ?? [],
        payments: paid.map((p) => ({
          provider: p.provider,
          amountPaise: p.amountPaise,
          feePaise: p.feePaise,
          feeTaxPaise: p.feeTaxPaise,
          method: parseMethodDetail(p.methodDetail),
          currency: p.currency,
          settledBasePaise: p.settledBasePaise,
        })),
        rtoPaise: returned.reduce((n, r) => n + (r.courierCostPaise ?? 0), 0),
        feeGstClaimable: claimable,
        carriedOverPaise: o.carriedOverPaise,
        supplierCreditPaise: o.supplierCreditPaise ?? 0,
      },
    ]
  })
}

/** Settings › Costs for profit: the rates, and which methods take money so need one. */
export async function profitCostsView(tx: StoreTx, storeId: string) {
  const [s] = await tx
    .select({ apps: store.apps, payments: store.payments })
    .from(store)
    .where(eq(store.id, storeId))
  const settings = parsePaymentSettings(s?.payments)
  const enabled = settings.enabled
  const takesFee = (id: string) => id !== 'cod' && !FEE_FREE_METHODS.has(id)
  const gateways = enabled.filter(takesFee)
  const tablesOn = new Set(gateways.map(feeTableOf))
  const feeTables = Object.keys(FEE_TABLE_GATEWAYS).filter((id) => tablesOn.has(id))
  const costs = parseProfitCosts(s?.apps)
  const known = new Set([
    ...Object.keys(settings.providers).map(baseProviderId),
    ...Object.values(settings.inactive ?? {}).flat(),
    ...Object.keys(costs.gatewayFees),
    ...Object.keys(costs.gatewayMethodFees),
  ])
  const otherGateways = [...known]
    .filter((id) => takesFee(id) && !enabled.includes(id))
    .sort((a, b) => a.localeCompare(b))
  return {
    costs,
    /** Online gateways switched on (cash on delivery and money paid to you directly take none). */
    gateways,
    /**
     * Gateways switched off that were set up once or still have saved fee rates, so the
     * merchant can still see and edit their rates ("Show other gateways").
     */
    otherGateways,
    /** What each gateway really charged in the last 30 days, by card row (./profit-fee-averages). */
    realFees: await realFeeAverages(tx, storeId),
    /**
     * The gateways switched on that have their own fee card (Razorpay, Cashfree, PhonePe,
     * Snapmint), in FEE_TABLE_GATEWAYS order; Razorpay UPI QR shares Razorpay's.
     */
    feeTables,
    /** A gateway with its own fee card is on, so the rates by way of paying apply. */
    methodRatesOn: feeTables.length > 0,
    codOn: enabled.includes('cod'),
    /** GST on fees is claimed back, so profit leaves it out. */
    gstClaimable: await feeGstClaimable(tx, storeId),
  }
}

/** The store's fee rates (Settings › Costs for profit). */
export async function profitCosts(tx: StoreTx, storeId: string): Promise<ProfitCostSettings> {
  const [s] = await tx.select({ apps: store.apps }).from(store).where(eq(store.id, storeId))
  return parseProfitCosts(s?.apps)
}

export async function saveProfitCosts(
  tx: StoreTx,
  storeId: string,
  input: unknown,
): Promise<ProfitCostSettings> {
  const costs = ProfitCostSettingsSchema.parse(input)
  const apps = await lockStoreApps(tx, storeId)
  await tx
    .update(store)
    .set({ apps: withProfitCosts(apps, costs) })
    .where(eq(store.id, storeId))
  return costs
}

/** One order's profit; null when the store cannot see it. */
export async function orderProfit(ctx: StoreContext, orderId: string): Promise<OrderProfit | null> {
  const [facts] = await profitFacts(ctx.tx, [orderId])
  if (!facts) return null
  return computeOrderProfit({ ...facts, costs: await profitCosts(ctx.tx, ctx.storeId) })
}

export const CourierChargeInputSchema = z.object({
  shipmentId: z.uuid(),
  /** Null clears it (not known). */
  chargePaise: z.number().int().min(0).max(10_000_00).nullable(),
})

export class ShipmentNotFound extends CommerceError {
  constructor(id: string, storeId?: string) {
    super('SHIPMENT_NOT_FOUND', `Shipment ${id} not found`, { storeId })
  }
}

/** What the courier charged for a consignment, typed by the merchant. */
export async function setCourierCharge(
  ctx: StoreContext,
  raw: z.input<typeof CourierChargeInputSchema>,
): Promise<void> {
  const input = CourierChargeInputSchema.parse(raw)
  const [row] = await ctx.tx
    .update(shipment)
    .set({ courierChargePaise: input.chargePaise, updatedAt: new Date() })
    .where(eq(shipment.id, input.shipmentId))
    .returning({ id: shipment.id })
  if (!row) throw new ShipmentNotFound(input.shipmentId, ctx.storeId)
}
