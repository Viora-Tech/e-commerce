/** SOURCE OF TRUTH: trackNow, editShipmentTracking — WHAT: asks the courier for a parcel's status the moment its tracking number is saved by hand, and saves an edited one / WHY: the poll runs hourly (`apps/worker/src/shipping.ts`), so a number typed on an order read "Label created" until the next run or a press of Refresh tracking (owner, 21 Dec 2026) */
import {
  applyTracking,
  connectedProviderById,
  type ShipmentRow,
  type ShippingRegistry,
  TrackingEditRefused,
  updateShipmentTracking,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { shipment } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { ORPCError } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { connectedCourierApp } from './order-fulfil.service'
import { describeShipment, loadShippingSettings, type ShipmentDetails } from './shipping.service'

/** Saving the number never waits longer than this on a slow courier; the hourly poll follows. */
const TRACK_NOW_WAIT_MS = 5_000

/**
 * The parcel's fresh row, or null when there was nothing to record: no connected app carries it,
 * the merchant sets its status by hand (India Post), or the courier did not answer or does not
 * know the number yet. The number is saved either way.
 */
export async function trackNow(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string | null | undefined,
  waitMs: number = TRACK_NOW_WAIT_MS,
): Promise<ShipmentRow | null> {
  if (!shipmentId) return null
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row || row.status === 'cancelled' || !registry.get(row.provider)) return null
  const settings = await loadShippingSettings(tx, storeId)
  const provider = connectedProviderById(registry, settings, secret, row.provider)
  if (!provider || provider.tracksManually) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), waitMs)
  })
  // Only the courier call may fail quietly: a database error must still undo the save.
  const asked = provider.track(row.waybill).catch((err: unknown) => {
    logger.info('tracking not ready when the number was saved', {
      storeId,
      provider: row.provider,
      shipmentId,
      error: err,
    })
    return null
  })
  const tracking = await Promise.race([asked, late]).finally(() => clearTimeout(timer))
  if (!tracking) return null
  return (await applyTracking({ storeId, tx }, shipmentId, tracking)).shipment
}

/**
 * "Edit tracking": a new tracking number, courier or link. A courier-booked shipment may be
 * corrected while on its way (core's `trackingEditable`). A hand-entered one whose courier is a
 * connected app moves under that app, and the courier is asked at once. Returns the details view
 * again.
 */
export async function editShipmentTracking(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  shipmentId: string,
  input: { waybill: string; courier?: string | undefined; trackingUrl?: string | undefined },
  author: string,
): Promise<ShipmentDetails> {
  const [row] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId))
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Shipment not found.' })
  const r = await updateShipmentTracking({ storeId, tx }, shipmentId, input, author, {
    courierBooked: !!registry.get(row.provider),
    courierApp: (courier) => connectedCourierApp(tx, storeId, registry, secret, courier),
  }).catch((err: unknown) => {
    if (err instanceof TrackingEditRefused) {
      throw new ORPCError('BAD_REQUEST', { message: err.message })
    }
    throw err
  })
  const fresh = r.changed ? await trackNow(tx, storeId, registry, secret, shipmentId) : null
  return describeShipment(tx, registry, fresh ?? r.shipment)
}
