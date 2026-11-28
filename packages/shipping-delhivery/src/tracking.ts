/**
 * Delhivery's tracking answer (`/api/v1/packages/json/`) read in our terms: its scan vocabulary
 * reduced to our shipment statuses, and one shipment turned into a `Tracking`.
 */

import {
  courierTimeToIso,
  type ShipmentStatus,
  type Tracking,
  type TrackingEvent,
} from '@commerce/shipping'

/** Waybills per tracking call: Delhivery's documented maximum for `?waybill=a,b,c`. */
export const DELHIVERY_TRACK_BATCH = 50

type TrackShipment = {
  Shipment?: {
    AWB?: string
    Status?: {
      Status?: string
      StatusType?: string
      StatusDateTime?: string
      Instructions?: string
    }
    Scans?: Array<{
      ScanDetail?: {
        Scan?: string
        ScanType?: string
        ScanDateTime?: string
        ScannedLocation?: string
        Instructions?: string
      }
    }>
    ExpectedDeliveryDate?: string
  }
}

export type TrackResponse = { ShipmentData?: TrackShipment[] }

/**
 * Delhivery's scan vocabulary, reduced to ours. StatusType is the reliable
 * field: UD (undelivered = in flight), DL (delivered), RT (return), CN
 * (cancelled), PP (pending pickup), LT (lost). The free-text Status refines "in flight"
 * into picked up / out for delivery.
 */
export function mapDelhiveryStatus(
  statusType: string | undefined,
  status: string | undefined,
): ShipmentStatus {
  const type = (statusType ?? '').toUpperCase()
  const text = (status ?? '').toLowerCase()
  // Lost in transit: Delhivery's LT type, or a scan that says so ("LOST", "Shipment lost").
  if (type === 'LT' || /\blost\b/.test(text)) return 'lost'
  if (type === 'DL' || text.includes('delivered')) return 'delivered'
  if (type === 'RT' || text.startsWith('rto') || text.includes('returned')) return 'rto'
  if (type === 'CN' || text.includes('cancel')) return 'cancelled'
  if (text.includes('dispatched') || text.includes('out for delivery')) return 'out_for_delivery'
  if (type === 'PP' || text.includes('manifested') || text === 'not picked') return 'created'
  if (text.includes('picked') || text.includes('pickup')) return 'picked_up'
  if (type === 'UD') return 'in_transit'
  return 'in_transit'
}

/** One shipment of a tracking answer in our terms. Scan times are India time (IST, +05:30). */
export function delhiveryTracking(
  waybill: string,
  shipment: NonNullable<TrackShipment['Shipment']>,
): Tracking {
  const events: TrackingEvent[] = (shipment.Scans ?? [])
    .map((s) => s.ScanDetail)
    .filter((d): d is NonNullable<typeof d> => Boolean(d))
    .map((d) => ({
      // Delhivery writes India time without an offset; read as UTC it landed 5 h 30 min late.
      at: courierTimeToIso(d.ScanDateTime) ?? new Date(0).toISOString(),
      status: mapDelhiveryStatus(d.ScanType, d.Scan),
      description: d.Instructions || d.Scan || '',
      location: d.ScannedLocation,
    }))
    .sort((a, b) => a.at.localeCompare(b.at))
  return {
    waybill,
    status: mapDelhiveryStatus(shipment.Status?.StatusType, shipment.Status?.Status),
    events,
    trackingUrl: `https://www.delhivery.com/track/package/${encodeURIComponent(waybill)}`,
    expectedDate: shipment.ExpectedDeliveryDate?.slice(0, 10),
  }
}
