/** SOURCE OF TRUTH: editing a shipment's tracking — WHAT: the merchant corrects a shipment's tracking number, courier or tracking link (hand-entered, or courier-booked while the parcel is still on its way); the order timeline records it and the shopper gets `shipping_update` / WHY: a typo'd AWB or a parcel handed to a different courier left the shopper tracking the wrong number, and a courier that re-assigns an AWB (RapidShyp, #2503, 28 Nov 2026) needed a hand fix in the database */
import { order, orderNote, shipment } from '@commerce/db'
import { and, eq, ne } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { insertOutboxEvent } from '../outbox/write'
import type { ShipmentRow } from './shipments'
import { isTrackingLink, LINK_WITHOUT_NUMBER, resolveTracking } from './tracking-numbers'

export type ShipmentTrackingEdit = {
  waybill: string
  /** The courier that carries it ("Blue Dart"); empty clears it. */
  courier?: string | undefined
  /** The courier's tracking page for this parcel; empty clears it. */
  trackingUrl?: string | undefined
}

/**
 * Statuses a courier-booked shipment's AWB may be corrected in: still on its way. Once delivered,
 * back (RTO), lost or cancelled, its AWB is history the courier's records and claims rely on.
 */
const COURIER_EDITABLE: ReadonlySet<string> = new Set([
  'created',
  'picked_up',
  'in_transit',
  'out_for_delivery',
])

/** Whether "Edit tracking" is offered: any live hand-entered shipment, a courier one on its way. */
export function trackingEditable(status: string, courierBooked: boolean): boolean {
  return courierBooked ? COURIER_EDITABLE.has(status) : status !== 'cancelled'
}

export class TrackingEditRefused extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('TRACKING_EDIT_REFUSED', message, { storeId })
  }
}

/** "AWB A1 → B2, courier none → Blue Dart" for the timeline. */
function changeNote(before: ShipmentRow, after: ShipmentRow): string {
  const parts: string[] = []
  if (before.waybill !== after.waybill) parts.push(`AWB ${before.waybill} → ${after.waybill}`)
  if ((before.carrier ?? '') !== (after.carrier ?? '')) {
    parts.push(`courier ${before.carrier || 'none'} → ${after.carrier || 'none'}`)
  }
  if ((before.trackingUrl ?? '') !== (after.trackingUrl ?? '')) parts.push('tracking link changed')
  return `Tracking changed: ${parts.join(', ')}.`
}

/**
 * Save new tracking details on a shipment. Nothing happens when nothing changed. A cancelled
 * shipment, or an AWB another shipment of the same courier already uses, is refused; so is a
 * courier-booked one (`courierBooked`) past `trackingEditable`. A courier-booked shipment's new
 * AWB also clears its stored tracking (the old AWB's scans) so the tracker starts again on the
 * new one. Writes the timeline line and `shipment.tracking_updated`, which tells the shopper once
 * they had the shipped message. A hand-entered parcel whose courier is a connected app
 * (`courierApp`) moves under that app, so the hourly tracking poll follows it.
 */
export async function updateShipmentTracking(
  ctx: StoreContext,
  shipmentId: string,
  input: ShipmentTrackingEdit,
  author: string,
  opts: {
    courierBooked?: boolean
    /** The store's connected app for a courier name, if it has one. */
    courierApp?: (courier: string) => Promise<string | undefined>
  } = {},
): Promise<{ shipment: ShipmentRow; changed: boolean }> {
  const courierBooked = opts.courierBooked === true
  const [before] = await ctx.tx
    .select()
    .from(shipment)
    .where(eq(shipment.id, shipmentId))
    .for('update')
  if (!before) throw new TrackingEditRefused('Shipment not found.', ctx.storeId)
  if (before.status === 'cancelled') {
    throw new TrackingEditRefused('This shipment was cancelled.', ctx.storeId)
  }
  if (!trackingEditable(before.status, courierBooked)) {
    throw new TrackingEditRefused(
      'This parcel is no longer on its way, so its tracking number stays as the courier has it.',
      ctx.storeId,
    )
  }
  /* A link pasted in either box: its AWB (#2488, #2614). Pasted as the number it replaces the
     saved link sent back unchanged, which is the old number's; another link given stays. */
  const pasted = isTrackingLink(input.waybill)
  const sentUrl = input.trackingUrl?.trim()
  const newUrl = !!sentUrl && sentUrl !== before.trackingUrl
  const link = resolveTracking({
    trackingNumber: input.waybill,
    trackingUrl: pasted && !newUrl ? undefined : sentUrl,
  })
  if (link.unreadableLink) throw new TrackingEditRefused(LINK_WITHOUT_NUMBER, ctx.storeId)
  const waybill = link.waybill
  if (!waybill) throw new TrackingEditRefused('Enter a tracking number.', ctx.storeId)
  const chosen = input.courier === undefined ? before.carrier : input.courier.trim() || null
  // Only a new link names the courier, so clearing the courier on an old one sticks.
  const carrier = chosen ?? (pasted || newUrl ? link.courier : null)
  const app = !courierBooked && carrier ? await opts.courierApp?.(carrier) : undefined
  const provider = app ?? before.provider
  const typedUrl = pasted
    ? link.trackingUrl
    : sentUrl === undefined
      ? before.trackingUrl
      : sentUrl || null
  // A courier's tracking link left as it was names the old AWB: it follows the new one.
  const trackingUrl =
    courierBooked && waybill !== before.waybill && typedUrl && typedUrl === before.trackingUrl
      ? typedUrl.split(before.waybill).join(waybill)
      : typedUrl
  const sameDetails =
    waybill === before.waybill && carrier === before.carrier && trackingUrl === before.trackingUrl
  if (sameDetails && provider === before.provider) {
    return { shipment: before, changed: false }
  }
  if (waybill !== before.waybill || provider !== before.provider) {
    const [taken] = await ctx.tx
      .select({ id: shipment.id, orderId: shipment.orderId, number: order.number })
      .from(shipment)
      .innerJoin(order, eq(order.id, shipment.orderId))
      .where(
        and(
          eq(shipment.provider, provider),
          eq(shipment.waybill, waybill),
          ne(shipment.id, before.id),
        ),
      )
      .limit(1)
    if (taken) {
      throw new TrackingEditRefused(
        taken.orderId === before.orderId
          ? 'Another shipment on this order already uses this tracking number.'
          : `Tracking number ${waybill} is already on order #${taken.number}.`,
        ctx.storeId,
      )
    }
  }
  const [after] = await ctx.tx
    .update(shipment)
    .set({
      provider,
      waybill,
      carrier,
      trackingUrl,
      // The old AWB's scans are not this parcel's any more; the tracker reads the new one.
      ...(courierBooked && waybill !== before.waybill ? { tracking: null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(shipment.id, before.id))
    .returning()
  if (!after) throw new TrackingEditRefused('Shipment not found.', ctx.storeId)
  // Only linked to the courier app: nothing the timeline or the shopper would see changed.
  if (sameDetails) return { shipment: after, changed: true }
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: after.orderId,
    body: changeNote(before, after),
    author,
  })
  await insertOutboxEvent(ctx.tx, ctx.storeId, 'shipment.tracking_updated', {
    orderId: after.orderId,
    shipmentId: after.id,
  })
  return { shipment: after, changed: true }
}
