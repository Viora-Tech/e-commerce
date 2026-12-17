/** SOURCE OF TRUTH: facts about an order that returns, exchanges and warranty claims all read — WHAT: when it reached the shopper, how many units of each line are already on their way back, and its lines with a picture / WHY: the three kinds of request must agree on what can still go back; split from service.ts, which owns every state change */
import {
  media,
  type order,
  orderLine,
  productMedia,
  returnRequest,
  returnRequestLine,
  shipment,
  variant,
} from '@commerce/db'
import type { Tracking } from '@commerce/shipping'
import { and, asc, desc, eq, inArray, notInArray, or } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { ACTIVE_RETURN_STATUSES } from './policy'

/**
 * When the parcel reached the shopper: the merchant's "mark as delivered", or
 * the courier's delivered scan (its event time, else when we recorded it).
 */
export async function deliveredAtFor(
  ctx: StoreContext,
  o: Pick<typeof order.$inferSelect, 'id' | 'deliveredAt'>,
): Promise<Date | null> {
  if (o.deliveredAt) return o.deliveredAt
  const rows = await ctx.tx
    .select({ tracking: shipment.tracking, updatedAt: shipment.updatedAt })
    .from(shipment)
    .where(and(eq(shipment.orderId, o.id), eq(shipment.status, 'delivered')))
    .orderBy(desc(shipment.updatedAt))
  const row = rows[0]
  if (!row) return null
  const events = (row.tracking as Tracking | null)?.events ?? []
  const scan = [...events].reverse().find((e) => e.status === 'delivered')
  const at = scan ? new Date(scan.at) : null
  return at && !Number.isNaN(at.getTime()) && at.getTime() > 0 ? at : row.updatedAt
}

/**
 * Units of each order line already in a live return, exchange or claim. A claim that ended with
 * the same item going back to the customer (repaired, or not accepted) is over: they still have
 * the item and can claim again.
 */
export async function alreadyReturning(
  ctx: StoreContext,
  orderId: string,
): Promise<Map<string, number>> {
  const rows = await ctx.tx
    .select({ lineId: returnRequestLine.orderLineId, quantity: returnRequestLine.quantity })
    .from(returnRequestLine)
    .innerJoin(returnRequest, eq(returnRequest.id, returnRequestLine.returnRequestId))
    .where(
      and(
        eq(returnRequest.orderId, orderId),
        inArray(returnRequest.kind, ['return', 'exchange', 'warranty']),
        inArray(returnRequest.status, [...ACTIVE_RETURN_STATUSES]),
        or(
          notInArray(returnRequest.kind, ['warranty']),
          notInArray(returnRequest.status, ['resolved']),
          inArray(returnRequest.resolution, ['refund', 'store_credit', 'exchange']),
        ),
      ),
    )
  const map = new Map<string, number>()
  for (const r of rows) {
    map.set(r.lineId, (map.get(r.lineId) ?? 0) + r.quantity)
  }
  return map
}

/**
 * The order reads "returned" only because an item was swapped for another size: its sale stands
 * (the new item's own order counts as nothing), so points and commissions on it stay.
 */
export async function swappedNotReturned(
  ctx: Pick<StoreContext, 'tx'>,
  orderId: string,
): Promise<boolean> {
  const rows = await ctx.tx
    .select({ kind: returnRequest.kind, resolution: returnRequest.resolution })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.orderId, orderId),
        inArray(returnRequest.status, ['received', 'resolved']),
      ),
    )
  return (
    rows.length > 0 &&
    rows.every((r) => r.kind === 'exchange' && (r.resolution ?? 'exchange') === 'exchange')
  )
}

export type OrderLineView = {
  id: string
  variantId: string
  productId: string
  title: string
  variantTitle: string | null
  quantity: number
  fulfilledQuantity: number
  unitPricePaise: number
  giftCard: boolean
  imageUrl: string | null
}

/** An order's lines with a picture each (the variant's own, else the product's first). */
export async function orderLinesWithImages(
  ctx: StoreContext,
  orderId: string,
): Promise<OrderLineView[]> {
  const lines = await ctx.tx
    .select({
      id: orderLine.id,
      variantId: orderLine.variantId,
      title: orderLine.title,
      variantTitle: orderLine.variantTitle,
      quantity: orderLine.quantity,
      fulfilledQuantity: orderLine.fulfilledQuantity,
      unitPricePaise: orderLine.unitPricePaise,
      giftCard: orderLine.giftCard,
      productId: variant.productId,
      variantImage: media.url,
    })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .leftJoin(media, eq(media.id, variant.mediaId))
    .where(eq(orderLine.orderId, orderId))
    .orderBy(asc(orderLine.id))
  const productIds = [...new Set(lines.map((l) => l.productId))]
  const images = productIds.length
    ? await ctx.tx
        .select({ productId: productMedia.productId, url: media.url })
        .from(productMedia)
        .innerJoin(media, eq(media.id, productMedia.mediaId))
        .where(and(inArray(productMedia.productId, productIds), eq(productMedia.position, 0)))
    : []
  return lines.map((l) => ({
    id: l.id,
    variantId: l.variantId,
    productId: l.productId,
    title: l.title ?? '',
    variantTitle: l.variantTitle,
    quantity: l.quantity,
    fulfilledQuantity: l.fulfilledQuantity,
    unitPricePaise: l.unitPricePaise,
    giftCard: l.giftCard,
    imageUrl: l.variantImage ?? images.find((i) => i.productId === l.productId)?.url ?? null,
  }))
}
