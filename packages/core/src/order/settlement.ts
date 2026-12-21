/** SOURCE OF TRUTH: parcelMoney, settlementPayments, currencyMoney — WHAT: the rows goods-value.ts works on: one parcel's units and its share of the order's money, and the payments that settled the order / WHY: a parcel's GST invoice and the customs value of the same parcel must start from the same figures / WHERE: plugin-gst-invoices (parcels.ts, issue.ts), shipping/customs-value.ts */
import {
  fulfillmentOrder,
  fulfillmentOrderLine,
  order,
  orderLine,
  payment,
  type StoreTx,
} from '@commerce/db'
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import { allocatePaise } from '../tax/gst'
import { type CurrencyMoney, orderInCurrency, type RupeeMoney } from './customer-currency'
import type { SettlementPayment } from './goods-value'

export type ParcelMoney = {
  /** Units of each order line in this parcel. */
  quantities: Map<string, number>
  shippingPaise: number
  discountPaise: number
  paymentAdjustmentPaise: number
  totalPaise: number
  /** The parcel's stored GST split; null when it has none (worked out from the lines). */
  taxBreakdown: unknown
}

/**
 * One live parcel's goods and money: its stored share, else the order's money shared by goods
 * value over the live parcels. Null when the parcel is cancelled or not this order's.
 */
export async function parcelMoney(
  tx: StoreTx,
  orderId: string,
  parcelId: string,
): Promise<ParcelMoney | null> {
  const parcels = await tx
    .select()
    .from(fulfillmentOrder)
    .where(and(eq(fulfillmentOrder.orderId, orderId), ne(fulfillmentOrder.status, 'cancelled')))
    .orderBy(asc(fulfillmentOrder.position))
  const at = parcels.findIndex((p) => p.id === parcelId)
  const parcel = parcels[at]
  if (!parcel) return null
  const rows = await tx
    .select({
      fulfillmentOrderId: fulfillmentOrderLine.fulfillmentOrderId,
      orderLineId: fulfillmentOrderLine.orderLineId,
      quantity: fulfillmentOrderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
    })
    .from(fulfillmentOrderLine)
    .innerJoin(orderLine, eq(orderLine.id, fulfillmentOrderLine.orderLineId))
    .where(eq(orderLine.orderId, orderId))
  const quantities = new Map<string, number>()
  for (const r of rows) {
    if (r.fulfillmentOrderId !== parcelId) continue
    quantities.set(r.orderLineId, (quantities.get(r.orderLineId) ?? 0) + r.quantity)
  }
  if (parcel.totalPaise !== null) {
    return {
      quantities,
      shippingPaise: parcel.shippingPaise ?? 0,
      discountPaise: parcel.discountPaise ?? 0,
      paymentAdjustmentPaise: parcel.adjustmentPaise ?? 0,
      totalPaise: parcel.totalPaise,
      taxBreakdown: parcel.taxBreakdown,
    }
  }
  const [o] = await tx.select().from(order).where(eq(order.id, orderId))
  if (!o) return null
  const goods = parcels.map((p) =>
    rows
      .filter((r) => r.fulfillmentOrderId === p.id)
      .reduce((sum, r) => sum + r.quantity * r.unitPricePaise, 0),
  )
  const shareOf = (total: number) =>
    (total < 0 ? -1 : 1) * (allocatePaise(Math.abs(total), goods)[at] ?? 0)
  const shippingPaise = shareOf(o.shippingPaise)
  const discountPaise = shareOf(o.discountPaise)
  const paymentAdjustmentPaise = shareOf(o.paymentAdjustmentPaise)
  return {
    quantities,
    shippingPaise,
    discountPaise,
    paymentAdjustmentPaise,
    totalPaise: (goods[at] ?? 0) - discountPaise + paymentAdjustmentPaise + shippingPaise,
    // One parcel is the whole order: its recorded split applies as it is.
    taxBreakdown: parcels.length === 1 ? o.taxBreakdown : null,
  }
}

/** The payments that settled an order. One flagged to give back (a second capture) sold nothing. */
export async function settlementPayments(
  tx: StoreTx,
  orderId: string,
): Promise<SettlementPayment[]> {
  return tx
    .select({
      currency: payment.currency,
      amountPaise: payment.amountPaise,
      amountMinor: payment.amountMinor,
      settledBasePaise: payment.settledBasePaise,
    })
    .from(payment)
    .where(
      and(
        eq(payment.orderId, orderId),
        inArray(payment.status, ['captured', 'refunded']),
        eq(payment.refundNeeded, false),
      ),
    )
}

/**
 * The order, or one parcel of it, in the currency it was paid in (`orderInCurrency`); null when
 * it stays in rupees.
 */
export async function currencyMoney(
  tx: StoreTx,
  input: {
    order: typeof order.$inferSelect
    /** Every line of the order. */
    lines: readonly {
      id: string
      quantity: number
      unitPricePaise: number
      shownMinor: number | null
    }[]
    payments: readonly SettlementPayment[]
    parcelId: string | null
  },
): Promise<CurrencyMoney | null> {
  const { order: o, lines, payments, parcelId } = input
  const parcels = parcelId ? await parcelShares(tx, o.id) : []
  const parcelAt = parcelId ? parcels.findIndex((p) => p.id === parcelId) : null
  if (parcelAt === -1) return null
  return orderInCurrency({
    order: {
      shippingPaise: o.shippingPaise,
      discountPaise: o.discountPaise,
      adjustmentPaise: o.paymentAdjustmentPaise,
      totalPaise: o.totalPaise,
      quantities: new Map(lines.map((l) => [l.id, l.quantity])),
    },
    lines,
    shown: {
      currency: o.presentmentCurrency,
      totalMinor: o.presentmentTotalMinor,
      shippingMinor: o.presentmentShippingMinor,
      discountMinor: o.presentmentDiscountMinor,
    },
    payments,
    parcels,
    parcelAt,
  })
}

/** Every live parcel's units and share of the order's rupees, in parcel order. */
async function parcelShares(
  tx: StoreTx,
  orderId: string,
): Promise<(RupeeMoney & { id: string })[]> {
  const rows = await tx
    .select({ id: fulfillmentOrder.id })
    .from(fulfillmentOrder)
    .where(and(eq(fulfillmentOrder.orderId, orderId), ne(fulfillmentOrder.status, 'cancelled')))
    .orderBy(asc(fulfillmentOrder.position))
  const shares: (RupeeMoney & { id: string })[] = []
  for (const { id } of rows) {
    const m = await parcelMoney(tx, orderId, id)
    if (m) shares.push({ ...m, id, adjustmentPaise: m.paymentAdjustmentPaise })
  }
  return shares
}
