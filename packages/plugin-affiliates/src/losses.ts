/** SOURCE OF TRUTH: what an order lost that counts against its commission — WHAT: the goods' price, the money refunded and the parcels that came back undelivered (RTO), each counted once / WHY: refunds, returned parcels and order edits all shrink the same commission, so they must agree on what is gone */
import { ORDER_EDIT_REFUND_REASON } from '@commerce/core'
import {
  type order,
  orderLine,
  payment,
  refund,
  returnRequest,
  returnRequestLine,
  type StoreTx,
  shipment,
} from '@commerce/db'
import { and, asc, eq, ne, sql } from 'drizzle-orm'

type OrderRow = typeof order.$inferSelect

/**
 * What a refund is measured against: the goods the shopper paid for, without shipping and a
 * payment-method fee. Refunds come off the goods first, so refunding every item reverses the
 * commission even when the shipping charge was kept.
 */
export function goodsPaidPaise(
  o: Pick<OrderRow, 'totalPaise' | 'shippingPaise' | 'paymentAdjustmentPaise'>,
): number {
  return Math.max(0, o.totalPaise - o.shippingPaise - Math.max(0, o.paymentAdjustmentPaise))
}

/** One RTO task: the parcel's share of the goods and the refunds settled on it. */
type ReturnedParcel = { valuePaise: number; refundIds: string[] }

/**
 * The parcels that came back and were not sent out again, each worth its units' share of the
 * goods by price (shipped lines only). `all`: every unit of the order came back.
 */
async function returnedParcels(
  tx: StoreTx,
  orderId: string,
  goodsPaise: number,
): Promise<{ parcels: ReturnedParcel[]; all: boolean }> {
  const rows = await tx
    .select({
      taskId: returnRequest.id,
      refundIds: returnRequest.refundIds,
      lineId: returnRequestLine.orderLineId,
      quantity: returnRequestLine.quantity,
    })
    .from(returnRequest)
    .innerJoin(returnRequestLine, eq(returnRequestLine.returnRequestId, returnRequest.id))
    .where(
      and(
        eq(returnRequest.orderId, orderId),
        eq(returnRequest.kind, 'rto'),
        sql`${returnRequest.resolution} is distinct from 'reship'`,
        // A new label for the same parcel is a re-ship too, booked without the Re-ship button.
        sql`not exists (
          select 1 from ${shipment} back
          join ${shipment} again on again.order_id = back.order_id
            and again.fulfillment_order_id is not distinct from back.fulfillment_order_id
            and again.created_at > back.created_at
            and again.status not in ('cancelled', 'rto')
          where back.id = ${returnRequest.shipmentId})`,
      ),
    )
    .orderBy(asc(returnRequest.requestedAt), asc(returnRequest.id))
  if (rows.length === 0) return { parcels: [], all: false }
  const lines = await tx
    .select({
      id: orderLine.id,
      quantity: orderLine.quantity,
      unitPricePaise: orderLine.unitPricePaise,
    })
    .from(orderLine)
    .where(
      and(
        eq(orderLine.orderId, orderId),
        eq(orderLine.giftCard, false),
        eq(orderLine.requiresShipping, true),
      ),
    )
  const total = lines.reduce((sum, l) => sum + l.quantity * l.unitPricePaise, 0)
  // An edit may have taken units off since: a line never loses more than it has.
  const left = new Map(lines.map((l) => [l.id, l.quantity]))
  const parcels = new Map<string, { price: number; refundIds: string[] }>()
  for (const r of rows) {
    const line = lines.find((l) => l.id === r.lineId)
    if (!line) continue
    const units = Math.min(r.quantity, left.get(line.id) ?? 0)
    left.set(line.id, (left.get(line.id) ?? 0) - units)
    const p = parcels.get(r.taskId) ?? { price: 0, refundIds: r.refundIds }
    p.price += units * line.unitPricePaise
    parcels.set(r.taskId, p)
  }
  return {
    parcels: [...parcels.values()].map((p) => ({
      valuePaise: total > 0 ? Math.round((goodsPaise * p.price) / total) : 0,
      refundIds: p.refundIds,
    })),
    all: lines.length > 0 && [...left.values()].every((n) => n <= 0),
  }
}

/**
 * What counts against the commission, in the order's money: refunds, plus the goods of parcels
 * that came back, without counting a returned parcel and its own refund twice. A refund made on
 * the order page does not say what it was for: on a prepaid order it is first taken to be for the
 * returned parcel; on cash on delivery that parcel was never paid, so it is for something else.
 *
 * An order edit's refunds do not count: the edit already lowered the order's total, and the
 * commission is recomputed from the edited lines (`commission-edit.ts`). Nor does sending back a
 * second or late payment (`refund_needed`): the sale still stands.
 */
export async function lostForCommission(
  tx: StoreTx,
  o: Pick<
    OrderRow,
    'id' | 'totalPaise' | 'shippingPaise' | 'paymentAdjustmentPaise' | 'paymentMethod'
  >,
): Promise<number> {
  const goods = goodsPaidPaise(o)
  const refunds = await tx
    .select({ id: refund.id, amountPaise: refund.amountPaise })
    .from(refund)
    .innerJoin(payment, eq(payment.id, refund.paymentId))
    .where(
      and(
        eq(refund.orderId, o.id),
        ne(refund.status, 'failed'),
        eq(payment.refundNeeded, false),
        sql`${refund.reason} is distinct from ${ORDER_EDIT_REFUND_REASON}`,
      ),
    )
  const refunded = refunds.reduce((sum, r) => sum + r.amountPaise, 0)
  const { parcels, all } = await returnedParcels(tx, o.id, goods)
  if (all) return Math.max(goods, refunded)
  if (parcels.length === 0) return refunded
  const amountOf = (ids: string[]) =>
    refunds.filter((r) => ids.includes(r.id)).reduce((sum, r) => sum + r.amountPaise, 0)
  // The returned goods not given back through their own RTO task yet.
  const open = parcels.reduce(
    (sum, p) => sum + Math.max(0, p.valuePaise - amountOf(p.refundIds)),
    0,
  )
  if (o.paymentMethod === 'cod') return refunded + open
  const settled = await tx
    .select({ refundIds: returnRequest.refundIds })
    .from(returnRequest)
    .where(eq(returnRequest.orderId, o.id))
  const known = amountOf(settled.flatMap((r) => r.refundIds))
  return known + Math.max(refunded - known, open)
}
