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

type TrackScan = {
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
  /** Not in RapidShyp's B2C sample; read when sent, so an existing AWB can name its courier. */
  courier_name?: string | null
  courierName?: string | null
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

/**
 * An order's shipment as Track Order by order id shows it (`findShipmentId`): its id, and for an
 * order an earlier booking left on RapidShyp (`./booking`, `bookExisting`) its AWB, courier and
 * whether RapidShyp cancelled it. `said` is what Track Order answered, for staff messages.
 */
export type FoundShipment = {
  id: string | undefined
  said: string
  awb?: string | undefined
  courierName?: string | undefined
  cancelled?: boolean | undefined
}

/** The live shipment (one not cancelled) with an id, else a cancelled one, else null. */
export function foundShipment(shipments: TrackShipmentDetail[]): FoundShipment | null {
  const withId = shipments.filter((d) => d.shipment_id)
  const isCancelled = (d: TrackShipmentDetail) =>
    mapRapidshypStatus(d.current_tracking_status_code, d.shipment_status) === 'cancelled'
  const hit = withId.find((d) => !isCancelled(d)) ?? withId[0]
  if (!hit?.shipment_id) return null
  const awb = hit.awb?.trim()
  const courierName = (hit.courier_name ?? hit.courierName)?.trim()
  return {
    id: String(hit.shipment_id),
    said: '',
    ...(awb ? { awb } : {}),
    ...(courierName ? { courierName } : {}),
    ...(isCancelled(hit) ? { cancelled: true } : {}),
  }
}

/** Cancelled, or freed with De-allocate Shipment ("DEALLOCATED", "Courier de-allocated"). */
function isGone(d: TrackShipmentDetail): boolean {
  if (mapRapidshypStatus(d.current_tracking_status_code, d.shipment_status) === 'cancelled') {
    return true
  }
  return /de-?\s*allocat|unassign/i.test(
    `${d.shipment_status ?? ''} ${d.current_tracking_status_desc ?? ''}`,
  )
}

/**
 * Which shipment in a Track Order answer is the one for `awb` (labels, pickups, De-allocate).
 *
 * WHY (12 Dec 2026, order 2576): after a shipment was deallocated and cancelled on RapidShyp and
 * booked again, Print label failed with "RapidShyp gave no label". The old matcher took the
 * FIRST detail whose AWB was empty, and a deallocated shipment has an empty AWB, so the label was
 * asked for a dead shipment. Now an exact AWB match always wins (a live one before a cancelled
 * one); an empty-AWB detail is used only when it is the single live one.
 *
 * `anyAwb` (lookup by order id, whose answer is that one order): with no exact match, the single
 * live shipment is taken whatever AWB it shows (a pickup can move a parcel to a new AWB).
 */
export function shipmentForAwb(
  details: TrackShipmentDetail[],
  awb: string,
  { anyAwb = false }: { anyAwb?: boolean } = {},
): TrackShipmentDetail | undefined {
  const withId = details.filter((d) => d.shipment_id)
  const exact = withId.filter((d) => d.awb?.trim() === awb)
  if (exact.length > 0) return exact.find((d) => !isGone(d)) ?? exact[0]
  const candidates = withId.filter((d) => !isGone(d) && (anyAwb || !d.awb?.trim()))
  return candidates.length === 1 ? candidates[0] : undefined
}
