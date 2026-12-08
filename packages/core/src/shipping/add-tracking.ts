/** SOURCE OF TRUTH: adding tracking to a parcel already shipped without it
 * WHAT:  "Add tracking": a parcel packed with Ship › "Shipped yourself" / Mark as fulfilled and no
 *        tracking number gets its shipment row afterwards (courier, AWB, tracking link), without
 *        moving its quantities, stock or the order's fulfilled date. The timeline says so and,
 *        when the merchant asks, the shopper hears about it.
 * WHY:   order #2529 (owner, 7 Dec 2026): the only way to add the number later was Mark as
 *        unfulfilled and fulfil again, which re-dated the shipment and sent the messages again.
 * WHERE: `orders.addTracking` (api routers/order-undo.ts); the order page's More actions › Ship
 *        and the Fulfilled card's row ⋯. `untrackedParcels` feeds `orders.get`.
 */
import {
  fulfillmentOrder,
  fulfillmentOrderLine,
  notification,
  order,
  orderLine,
  orderNote,
  type StoreTx,
  shipment,
  shipmentSharedOrder,
} from '@commerce/db'
import { and, asc, eq, gt, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { packingSnapshot } from '../order/profit-parcels'
import { recomputeOrderStatuses } from '../order/recompute'
import { assertWaybillFree, TrackingNumberTaken } from '../order/waybill-owner'
import { insertOutboxEvent } from '../outbox/write'
import { awbFromTrackingUrl } from './tracking-numbers'

export type AddTrackingInput = {
  orderId: string
  /** The packed parcel; left out, the order's first parcel without tracking. */
  fulfillmentOrderId?: string | undefined
  /** Courier name typed or picked by the merchant ("Blue Dart"). */
  courier?: string | undefined
  /** The connected courier app the AWB was booked in, so its tracking poll follows it. */
  providerId?: string | undefined
  trackingNumber: string
  trackingUrl?: string | undefined
  /** True: the shopper gets the shipped message (or the new tracking details, if already told). */
  notifyCustomer?: boolean | undefined
}

export class AddTrackingRefused extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('ADD_TRACKING_REFUSED', message, { storeId })
  }
}

const MANUAL_PROVIDER = 'manual'

/**
 * The order's packed parcels that carry no live (not cancelled) shipment of their own, no
 * order-wide one and ride in no other order's box: where "Add tracking" is offered. Parcel order.
 */
export async function untrackedParcels(
  tx: StoreTx,
  orderId: string,
): Promise<{ id: string; position: number }[]> {
  const [o] = await tx
    .select({ status: order.status, deliveredAt: order.deliveredAt })
    .from(order)
    .where(eq(order.id, orderId))
  if (!o || o.status === 'draft' || o.status === 'cancelled' || o.deliveredAt) return []
  const parcels = await tx
    .select({
      id: fulfillmentOrder.id,
      position: fulfillmentOrder.position,
      packed: sql<number>`coalesce(sum(${fulfillmentOrderLine.fulfilledQuantity}), 0)::int`,
    })
    .from(fulfillmentOrder)
    .innerJoin(
      fulfillmentOrderLine,
      eq(fulfillmentOrderLine.fulfillmentOrderId, fulfillmentOrder.id),
    )
    .where(and(eq(fulfillmentOrder.orderId, orderId), ne(fulfillmentOrder.status, 'cancelled')))
    .groupBy(fulfillmentOrder.id, fulfillmentOrder.position)
    .orderBy(asc(fulfillmentOrder.position))
  const packed = parcels.filter((p) => p.packed > 0)
  if (packed.length === 0) return []
  const live = await tx
    .select({ fulfillmentOrderId: shipment.fulfillmentOrderId })
    .from(shipment)
    .where(and(eq(shipment.orderId, orderId), ne(shipment.status, 'cancelled')))
  const riding = await tx
    .select({ fulfillmentOrderId: shipmentSharedOrder.fulfillmentOrderId })
    .from(shipmentSharedOrder)
    .where(eq(shipmentSharedOrder.orderId, orderId))
  const covering = [...live, ...riding]
  // A shipment with no parcel was written for the whole order (several parcels packed at once).
  if (covering.some((c) => c.fulfillmentOrderId === null)) return []
  const covered = new Set(covering.map((c) => c.fulfillmentOrderId))
  return packed.filter((p) => !covered.has(p.id)).map(({ id, position }) => ({ id, position }))
}

/** Whether the shopper already got the "order shipped" message for this order. */
async function toldShipped(ctx: StoreContext, orderId: string): Promise<boolean> {
  const [told] = await ctx.tx
    .select({ id: notification.id })
    .from(notification)
    .where(
      and(
        eq(notification.orderId, orderId),
        eq(notification.template, 'order_shipped'),
        eq(notification.status, 'sent'),
      ),
    )
    .limit(1)
  return Boolean(told)
}

/**
 * Write the shipment for a packed parcel that has none: status `created`, linked to the parcel,
 * with the packing snapshot fulfil would have taken. Quantities, stock and `fulfilled_at` stay
 * as they are. Refuses a parcel that is not packed or already has a live shipment, and a
 * tracking number on another order (`TrackingNumberOnAnotherOrder`, as fulfil does) or on
 * another live shipment of this one. With `notifyCustomer`, a shopper never told it shipped
 * gets `order_shipped` now; one who was gets `shipping_update` with the new number.
 */
export async function addTrackingToParcel(
  ctx: StoreContext,
  input: AddTrackingInput,
  author: string | null = null,
): Promise<{ shipmentId: string }> {
  // Only a tracking link pasted: its AWB, so the link is not dropped (#2488, 8 Dec 2026).
  const waybill =
    input.trackingNumber.trim() ||
    (input.trackingUrl ? (awbFromTrackingUrl(input.trackingUrl) ?? '') : '')
  if (!waybill) throw new AddTrackingRefused('Enter a tracking number.', ctx.storeId)
  // One add at a time per order: a second click waits and then finds the parcel tracked.
  await ctx.tx.select({ id: order.id }).from(order).where(eq(order.id, input.orderId)).for('update')
  const open = await untrackedParcels(ctx.tx, input.orderId)
  const parcel = input.fulfillmentOrderId
    ? open.find((p) => p.id === input.fulfillmentOrderId)
    : open[0]
  if (!parcel) {
    throw new AddTrackingRefused(
      'This parcel is not packed, or it already has a shipment. Edit that shipment’s tracking instead.',
      ctx.storeId,
    )
  }
  const courier = input.courier?.trim() || null
  const provider = input.providerId?.trim() || courier || MANUAL_PROVIDER
  // Another order's AWB is refused, never taken over (#2462/#2464); "Same box as #A" is for that.
  await assertWaybillFree(ctx, { provider, waybill, orderId: input.orderId })

  const units = await ctx.tx
    .select({ variantId: orderLine.variantId, quantity: fulfillmentOrderLine.fulfilledQuantity })
    .from(fulfillmentOrderLine)
    .innerJoin(orderLine, eq(orderLine.id, fulfillmentOrderLine.orderLineId))
    .where(
      and(
        eq(fulfillmentOrderLine.fulfillmentOrderId, parcel.id),
        gt(fulfillmentOrderLine.fulfilledQuantity, 0),
        eq(orderLine.giftCard, false),
      ),
    )
  const packing = await packingSnapshot(ctx.tx, units)
  const [row] = await ctx.tx
    .insert(shipment)
    .values({
      storeId: ctx.storeId,
      orderId: input.orderId,
      fulfillmentOrderId: parcel.id,
      provider,
      waybill,
      carrier: courier,
      status: 'created',
      trackingUrl: input.trackingUrl?.trim() || null,
      ...packing,
    })
    .onConflictDoUpdate({
      target: [shipment.provider, shipment.waybill],
      set: {
        fulfillmentOrderId: parcel.id,
        status: 'created',
        carrier: courier,
        trackingUrl: input.trackingUrl?.trim() || null,
        updatedAt: new Date(),
      },
      // Only this order's own cancelled row comes back (a label it once closed).
      setWhere: sql`${shipment.orderId} = ${input.orderId} and ${shipment.status} = 'cancelled'`,
    })
    .returning({ id: shipment.id })
  if (!row) {
    const [mine] = await ctx.tx
      .select({ id: shipment.id })
      .from(shipment)
      .where(
        and(
          eq(shipment.orderId, input.orderId),
          eq(shipment.provider, provider),
          eq(shipment.waybill, waybill),
        ),
      )
    if (mine) {
      throw new AddTrackingRefused(
        'Another shipment on this order already uses this tracking number.',
        ctx.storeId,
      )
    }
    throw new TrackingNumberTaken(waybill, ctx.storeId)
  }

  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: input.orderId,
    body: `Tracking added: ${courier ?? 'courier not named'}, AWB ${waybill}.`,
    author,
  })
  if (input.notifyCustomer) {
    if (await toldShipped(ctx, input.orderId)) {
      await insertOutboxEvent(ctx.tx, ctx.storeId, 'shipment.tracking_updated', {
        orderId: input.orderId,
        shipmentId: row.id,
      })
    } else {
      /* The shipped message, without writing `order.fulfilled` again (that would re-run apps,
         automations and the GST invoice). This row only queues one order email. */
      await insertOutboxEvent(ctx.tx, ctx.storeId, 'automation.order_update', {
        orderId: input.orderId,
        notificationTemplate: 'order_shipped',
      })
    }
  }
  await recomputeOrderStatuses(ctx, input.orderId, { notifyCustomer: false })
  return { shipmentId: row.id }
}
