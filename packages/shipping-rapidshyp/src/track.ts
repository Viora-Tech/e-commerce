/**
 * RapidShyp's B2C Tracking API answer (`POST /rapidshyp/apis/v1/track_order`), read into the
 * shared `Tracking`.
 *
 * Scan field names: RapidShyp's tracking docs (docs.rapidshyp.com, "B2B Tracking API" sample;
 * the B2C sample shows `track_scans` only as `[]` or `null`) give each scan as
 * `{ scan, scan_datetime, scan_location, rapidshyp_status_code }`, with times like
 * "08-05-2026 20:12:48" (day first, India time, no offset). Until 28 Nov 2026 this read
 * `date` / `status_code` / `status_description`, which RapidShyp never sends, so every scan time
 * was unreadable and fell back to `new Date(0)`: tracking showed 1 Jan 1970. The old names are
 * still read as a fallback; a scan whose time cannot be read is left out, never dated 1970.
 */
import { calendarDayOf } from '@commerce/dates'
import {
  CourierError,
  courierTimeToIso,
  type Tracking,
  type TrackingEvent,
} from '@commerce/shipping'
import { mapRapidshypStatus } from './status'

export type TrackScan = {
  /** RapidShyp's wording ("Order registered", "In transit"). */
  scan?: string | null
  /** "DD-MM-YYYY HH:MM:SS", India time. */
  scan_datetime?: string | null
  scan_location?: string | null
  /** RapidShyp's own status code (SCB, PUC, INT, DEL...). */
  rapidshyp_status_code?: string | null
  /** Names this adapter read before 28 Nov 2026; kept as a fallback only. */
  status_code?: string | null
  status_description?: string | null
  date?: string | null
  location?: string | null
}

export type TrackShipmentDetail = {
  shipment_id?: string
  awb?: string
  shipment_status?: string
  current_tracking_status_code?: string | null
  current_tracking_status_desc?: string | null
  current_status_date?: string | null
  current_courier_edd?: string | null
  track_scans?: TrackScan[] | null
}

export type TrackOrderResponse = {
  success?: boolean
  msg?: string
  records?: Array<{ shipment_details?: TrackShipmentDetail[] }>
}

/** One scan as a tracking event, or null when its time cannot be read (never the epoch). */
function scanEvent(s: TrackScan, shipmentStatus: string | undefined): TrackingEvent | null {
  const at = courierTimeToIso(s.scan_datetime ?? s.date)
  if (!at) return null
  const code = s.rapidshyp_status_code ?? s.status_code
  const location = s.scan_location ?? s.location
  return {
    at,
    status: mapRapidshypStatus(code, shipmentStatus),
    description: s.scan || s.status_description || code || '',
    ...(location ? { location } : {}),
  }
}

/**
 * The tracking for `waybill` from a Track Order answer. No record of the AWB throws a
 * `CourierError` with detail `no_record`, which the tracker turns into the order note.
 */
export function rapidshypTracking(
  provider: string,
  waybill: string,
  data: TrackOrderResponse,
): Tracking {
  const detail = data.records
    ?.flatMap((r) => r.shipment_details ?? [])
    .find((d) => !d.awb || d.awb === waybill)
  if (!data.success || !detail) {
    throw new CourierError('bad_response', provider, 'RapidShyp has no record of this AWB.', {
      detail: { code: 'no_record' },
    })
  }

  const status = mapRapidshypStatus(detail.current_tracking_status_code, detail.shipment_status)
  const events = (detail.track_scans ?? [])
    .map((s) => scanEvent(s, detail.shipment_status))
    .filter((e): e is TrackingEvent => e !== null)
  if (events.length === 0) {
    // No readable scan: one event for the current status, dated by RapidShyp when it says.
    const at = courierTimeToIso(detail.current_status_date) ?? new Date().toISOString()
    events.push({
      at,
      status,
      description: detail.current_tracking_status_desc || detail.shipment_status || '',
    })
  }
  events.sort((a, b) => a.at.localeCompare(b.at))
  /* Day first like every RapidShyp date ("30-11-2026"). The adapter before 28 Nov sliced it and
     stored "30-11-2026" as the day, which the order page could not format ("Invalid time value").
     Only a real `YYYY-MM-DD` is ever stored; an unreadable date is left out. */
  const edd = courierTimeToIso(detail.current_courier_edd)
  const expectedDate = calendarDayOf(edd ?? detail.current_courier_edd) ?? undefined

  return {
    waybill,
    status,
    events,
    ...(expectedDate ? { expectedDate } : {}),
  }
}
