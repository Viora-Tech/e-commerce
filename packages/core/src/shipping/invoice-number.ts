/** SOURCE OF TRUTH: the order's issued GST invoice, for couriers — WHAT: its number and goods lines for a booking / WHY: export papers must match the GST invoice */
import { sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

export type IssuedInvoice = {
  number: string
  /** The parcel it bills; null for one that bills the whole order. */
  fulfillmentOrderId: string | null
  snapshot: unknown
}

/**
 * The order's issued GST tax invoice ("VI/EXP/26-27/004"), for couriers that print the
 * invoice on their papers (ShipGlobal's export booking sends it as `invoice_no`). The invoice of
 * the parcel being booked wins over an order-level one; the latest issued counts. Null when the
 * GST invoices app has issued none for the order; the courier then gets the order number.
 *
 * The invoice table belongs to the GST invoices app, so this reads it by name rather than by
 * importing the app's schema (core does not depend on apps).
 */
export async function issuedInvoice(
  ctx: Pick<StoreContext, 'tx'>,
  orderId: string,
  fulfillmentOrderId: string | null,
): Promise<IssuedInvoice | null> {
  const rows = await ctx.tx.execute<{
    number: string
    fulfillment_order_id: string | null
    snapshot: unknown
  }>(sql`
    select number, fulfillment_order_id, snapshot from invoice
    where order_id = ${orderId}
      and kind = 'tax_invoice'
      and status = 'issued'
      and number is not null
    order by (fulfillment_order_id is not distinct from ${fulfillmentOrderId}) desc,
             created_at desc
    limit 1`)
  const row = rows[0]
  return row
    ? {
        number: row.number,
        fulfillmentOrderId: row.fulfillment_order_id,
        snapshot: row.snapshot,
      }
    : null
}

type SnapshotLine = {
  charge?: unknown
  orderLineId?: unknown
  quantity?: unknown
  totalPaise?: unknown
}

/**
 * The invoice's goods lines by order line: units and what they were billed at. Empty when the
 * invoice bills another parcel, or was issued before lines recorded their order line.
 */
export function invoiceGoods(
  invoice: IssuedInvoice,
  parcelId: string | null,
): Map<string, { quantity: number; paise: number }> {
  const goods = new Map<string, { quantity: number; paise: number }>()
  if (invoice.fulfillmentOrderId !== null && invoice.fulfillmentOrderId !== parcelId) return goods
  const lines = (invoice.snapshot as { lines?: SnapshotLine[] } | null)?.lines
  for (const l of Array.isArray(lines) ? lines : []) {
    if (l.charge || typeof l.orderLineId !== 'string') continue
    if (typeof l.quantity !== 'number' || typeof l.totalPaise !== 'number') continue
    const had = goods.get(l.orderLineId) ?? { quantity: 0, paise: 0 }
    goods.set(l.orderLineId, {
      quantity: had.quantity + l.quantity,
      paise: had.paise + l.totalPaise,
    })
  }
  return goods
}
