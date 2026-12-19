/** SOURCE OF TRUTH: findSerial, serialUnitDetail — WHAT: what a scan finds (more than one unit when two brands use the same serial), and one unit with its customer, parcel, supplier and whole life / WHY: the unit page and the app's "Look up" show the same facts from one read */
import {
  order,
  purchaseOrder,
  returnRequest,
  serialEvent,
  serialUnit,
  shipment,
} from '@commerce/db'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { deliveredAtFor } from '../returns/order-facts'
import { type ReturnKind, returnLabel } from '../returns/policy'
import { serialKey } from './rules'
import { findByKeys, SerialError } from './units'
import { rowsByIds, type SerialRow, type SerialViewer, serialRows, unitQuery } from './view'

/** Every unit with exactly this serial (case and spaces aside); empty when it is not on record. */
export async function findSerial(
  ctx: StoreContext,
  serial: string,
  viewer: SerialViewer,
): Promise<SerialRow[]> {
  const units = await findByKeys(ctx, [serialKey(serial)])
  return rowsByIds(
    ctx,
    units.map((u) => u.id),
    viewer,
  )
}

export type SerialLifeEvent = {
  id: string
  /**
   * `packed` with a `return` on it: the same unit was sent to the customer again. `corrected`:
   * `note` is the serial before. `written_off`: `note` is the reason.
   */
  kind: (typeof serialEvent.$inferSelect)['kind']
  at: Date
  order: { id: string; number: number } | null
  purchaseOrder: { id: string; number: number } | null
  return: { id: string; label: string; kind: ReturnKind } | null
  note: string | null
  /** The staff member's email; null when it happened by itself. */
  author: string | null
}

export type SerialUnitDetail = SerialRow & {
  supplier: { id: string | null; name: string } | null
  /** What the customer paid for one; null while in stock. */
  unitPricePaise: number | null
  customer: { id: string | null; name: string | null; phone: string | null } | null
  payment: { totalPaise: number; status: string; method: string | null } | null
  shipment: {
    id: string
    provider: string
    carrier: string | null
    waybill: string
    trackingUrl: string | null
    status: string
    deliveredAt: Date | null
  } | null
  /** Newest first. */
  life: SerialLifeEvent[]
}

/** One unit with its whole life. Throws `SERIAL_NOT_FOUND`. */
export async function serialUnitDetail(
  ctx: StoreContext,
  id: string,
  viewer: SerialViewer,
): Promise<SerialUnitDetail> {
  const [found] = await unitQuery(ctx).where(
    and(eq(serialUnit.id, id), eq(serialUnit.storeId, ctx.storeId)),
  )
  const [row] = found ? await serialRows(ctx, [found], viewer) : []
  if (!found || !row) {
    throw new SerialError('SERIAL_NOT_FOUND', 'Serial number not found.', { storeId: ctx.storeId })
  }
  const o = found.order
  return {
    ...row,
    supplier: found.supplierName ? { id: found.supplierId, name: found.supplierName } : null,
    unitPricePaise: o ? found.unitPricePaise : null,
    customer:
      o && viewer.customers
        ? { id: found.customerId, name: found.customerName, phone: found.phone }
        : null,
    payment:
      o && viewer.customers
        ? { totalPaise: o.totalPaise, status: o.paymentStatus, method: o.paymentMethod }
        : null,
    shipment: o ? await parcelOf(ctx, o, found.unit.fulfillmentOrderId) : null,
    life: await lifeOf(ctx, id),
  }
}

/** The label the unit went out with: its own parcel's, else the order's latest. */
async function parcelOf(
  ctx: StoreContext,
  o: { id: string; deliveredAt: Date | null },
  fulfillmentOrderId: string | null,
): Promise<SerialUnitDetail['shipment']> {
  const [s] = await ctx.tx
    .select()
    .from(shipment)
    .where(and(eq(shipment.orderId, o.id), sql`${shipment.status} <> 'cancelled'`))
    .orderBy(
      desc(sql`${shipment.fulfillmentOrderId} is not distinct from ${fulfillmentOrderId}::uuid`),
      desc(shipment.createdAt),
    )
    .limit(1)
  if (!s) return null
  return {
    id: s.id,
    provider: s.provider,
    carrier: s.carrier,
    waybill: s.waybill,
    trackingUrl: s.trackingUrl,
    status: s.status,
    deliveredAt: s.status === 'delivered' ? await deliveredAtFor(ctx, o) : null,
  }
}

async function lifeOf(ctx: StoreContext, unitId: string): Promise<SerialLifeEvent[]> {
  const rows = await ctx.tx
    .select({
      e: serialEvent,
      orderNumber: order.number,
      purchaseNumber: purchaseOrder.number,
      returnNumber: returnRequest.number,
      returnKind: returnRequest.kind,
    })
    .from(serialEvent)
    .leftJoin(order, eq(order.id, serialEvent.orderId))
    .leftJoin(purchaseOrder, eq(purchaseOrder.id, serialEvent.purchaseOrderId))
    .leftJoin(returnRequest, eq(returnRequest.id, serialEvent.returnRequestId))
    .where(eq(serialEvent.serialUnitId, unitId))
    .orderBy(asc(serialEvent.createdAt), asc(serialEvent.id))
  return rows.reverse().map((r) => ({
    id: r.e.id,
    kind: r.e.kind,
    at: r.e.createdAt,
    order:
      r.e.orderId && r.orderNumber !== null ? { id: r.e.orderId, number: r.orderNumber } : null,
    purchaseOrder:
      r.e.purchaseOrderId && r.purchaseNumber !== null
        ? { id: r.e.purchaseOrderId, number: r.purchaseNumber }
        : null,
    return:
      r.e.returnRequestId && r.returnNumber !== null && r.returnKind
        ? { id: r.e.returnRequestId, label: returnLabel(r.returnNumber), kind: r.returnKind }
        : null,
    note: r.e.note,
    author: r.e.author,
  }))
}
