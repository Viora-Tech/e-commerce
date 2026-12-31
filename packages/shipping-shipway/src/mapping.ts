/**
 * Shipway's wire shapes and the pure functions that build and read them. Source: Shipway's
 * Postman docs (apidocs.shipway.com, collection 14217096/TW74hQ7r, read 18 Dec 2026). Shipway has
 * no test mode, so nothing here has been tried against a live account. Anything the docs do not
 * show, and is therefore our best reading, is marked GUESS; check those on the first real parcel.
 */
import { logger } from '@commerce/observability/logging'
import {
  ASSUMED_WEIGHT_GRAMS,
  type CreateShipmentInput,
  courierTimeToIso,
  indiaLocalTime,
  type OwnCourierAccount,
  type ReturnPickupInput,
  type ShipmentAddress,
  type ShipmentStatus,
  type Tracking,
  type TrackingEvent,
} from '@commerce/shipping'

export const SHIPWAY_BASE_URL = 'https://app.shipway.com/api'

/** One row of `getshipwaycarrierrates`'s `rate_card`. */
export type RateCardRow = {
  carrier_id?: number | string
  courier_name?: string
  delivery_charge?: number | string
  rto_charge?: number | string
  /** Only on a COD ask, on top of `delivery_charge` (seen live, 19 Dec 2026). */
  cod_charges?: number | string
  charged_weight?: number | string
  zone?: number | string
}
export type RatesResponse = { success?: string | boolean; rate_card?: RateCardRow[] }

/** `getcarrier`: every carrier on the account. The merchant's own have `aggregator_carrier: false`. */
export type CarriersResponse = {
  message?:
    | Array<{
        id?: string | number
        name?: string
        carrier_title?: string
        aggregator_carrier?: boolean
      }>
    | string
}

/** The merchant's own courier accounts among `getcarrier`'s rows. */
export function readOwnAccounts(data: CarriersResponse): OwnCourierAccount[] {
  const rows = Array.isArray(data.message) ? data.message : []
  return rows.flatMap((r) => {
    const serviceId = r.id === undefined ? '' : String(r.id)
    if (!serviceId || r.aggregator_carrier !== false) return []
    const courierName = r.name?.trim() || 'Courier'
    return [{ serviceId, title: r.carrier_title?.trim() || courierName, courierName }]
  })
}

/** `pincodeserviceable`: a list per carrier and payment type, or a sentence when none serves. */
export type ServiceableResponse = {
  success?: number | boolean
  message?: Array<{ carrier_id?: string; name?: string; payment_type?: string }> | string
}

/** `v2orders` with `warehouse_id` set: the order, then the AWB and label in `awb_response`. */
export type OrderResponse = {
  success?: boolean | number | string
  message?: string
  awb_response?: {
    success?: boolean | number | string
    message?: string
    AWB?: string | number
    carrier_id?: string | number
    shipping_url?: string
  }
}

/** `Createreturns` with `return_warehouse_id`: the RMA, then the reverse AWB. */
export type ReturnResponse = {
  success?: boolean | number | string
  message?: string
  create_return_response?: { success?: number | boolean; rma_no?: string; message?: string }
  awb_response?: { success?: number | boolean; message?: string; AWB?: string | number }
}

export type CancelResponse = {
  success?: boolean
  error?: boolean
  message?: string
  shipment_success_tracking_numbers?: string
  shipment_failed_tracking_numbers?: string
  invalid_tracking_numbers?: string
}

export type PickupResponse = {
  success?: boolean | number | string
  error?: boolean | number | string
  message?: string
  // GUESS: the docs show only refusals; a pickup id field name is not documented.
  pickup_id?: string | number
}

export type TrackingRow = {
  awb?: string | number
  error?: string
  tracking_details?: {
    shipment_status?: string
    description?: string
    shipment_details?: Array<{
      courier_id?: string
      courier_name?: string
      order_id?: string
      current_status?: string
    }>
    track_url?: string
    tracking_history?: Array<{
      status?: string
      location?: string
      timestamp?: string
      remarks?: string
    }>
  }
}

export type WarehouseRow = {
  warehouse_id?: string
  title?: string
  city?: string
  pincode?: string
  default?: string
}

/** A Shipway answer's `success`: `true`, `1`, `"1"` or `"success"` all mean yes. */
export const isYes = (v: unknown): boolean =>
  v === true || v === 1 || v === '1' || (typeof v === 'string' && v.toLowerCase() === 'success')

const rupees = (paise: number): string => (Math.round(paise) / 100).toFixed(2)

/** "Asha Verma Rao" → first "Asha", last "Verma Rao"; one word goes in first only. */
function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/)
  return { first: parts[0] ?? '', last: parts.slice(1).join(' ') }
}

/** Ten digits, as Indian couriers want a phone (a `+91` prefix is dropped). */
const phone10 = (raw: string): string => raw.replace(/\D/g, '').slice(-10)

/** The `<prefix>_*` address fields Shipway takes for billing and shipping alike. */
function addressFields(prefix: 'billing' | 'shipping', a: ShipmentAddress) {
  const { first, last } = splitName(a.name)
  return {
    [`${prefix}_address`]: a.line1,
    [`${prefix}_address2`]: a.line2 ?? '',
    [`${prefix}_city`]: a.city,
    [`${prefix}_state`]: a.state,
    [`${prefix}_country`]: a.country || 'IN',
    [`${prefix}_firstname`]: first,
    [`${prefix}_lastname`]: last,
    [`${prefix}_phone`]: phone10(a.phone),
    [`${prefix}_zipcode`]: a.pincode,
  }
}

function boxFields(dims: CreateShipmentInput['dimensionsCm']) {
  if (!dims) return {}
  return {
    box_length: String(Math.max(1, Math.round(dims.length))),
    box_breadth: String(Math.max(1, Math.round(dims.width))),
    box_height: String(Math.max(1, Math.round(dims.height))),
  }
}

/** "2026-12-18 14:05:00", India time, as Shipway's `order_date` wants it. */
const shipwayDateTime = (now: Date): string => indiaLocalTime(now).replace('T', ' ')

/**
 * The `v2orders` body that books a parcel ("Push order with label generation"). `order_weight`
 * is in GRAMS (docs: "Order weight (grams)"); an empty `carrier_id` lets Shipway pick its
 * recommended carrier. `order_total` is what the courier collects on a COD parcel (GUESS: the docs
 * call it "Final amount after checkout" and name no separate COD amount).
 */
export function orderBody(
  input: CreateShipmentInput,
  orderId: string,
  warehouses: { warehouseId: string; returnWarehouseId: string },
  now: Date,
): Record<string, unknown> {
  const cod = input.paymentMode === 'cod'
  return {
    order_id: orderId,
    // Docs: an integer, as in their example (`3411`); left empty, Shipway picks.
    carrier_id: /^\d+$/.test(input.serviceId ?? '') ? Number(input.serviceId) : '',
    warehouse_id: warehouses.warehouseId,
    return_warehouse_id: warehouses.returnWarehouseId,
    products: input.lines.map((l) => ({
      product: l.title.slice(0, 250),
      price: rupees(l.unitPricePaise),
      product_code: l.sku ?? '',
      product_quantity: String(l.quantity),
      discount: '0',
    })),
    discount: '0',
    shipping: '0',
    order_total: rupees(cod ? input.codAmountPaise : input.valuePaise),
    payment_type: cod ? 'C' : 'P',
    ...(input.to.email ? { email: input.to.email } : {}),
    ...addressFields('billing', input.to),
    ...addressFields('shipping', input.to),
    order_weight: String(Math.max(1, Math.round(input.weightGrams || ASSUMED_WEIGHT_GRAMS))),
    ...boxFields(input.dimensionsCm),
    order_date: shipwayDateTime(now),
    // Our invoice number goes as-is (prefix N: alphanumeric allowed).
    ...(input.invoiceNumber ? { invoice_number: input.invoiceNumber } : {}),
  }
}

/**
 * The `Createreturns` body for a reverse pickup ("Generate Reverse Pickup"): with
 * `return_warehouse_id` and no `carrier_id`, Shipway creates the return and assigns a reverse
 * AWB itself (needs reverse auto-assignment on in the Shipway panel). The shopper's address goes
 * in the shipping fields. return_order_status `R` makes refund_payment_id and transfer_details
 * mandatory (docs). The docs' "Refund Payment Methods" tables: COD refunds 1 Bank, 2 UPI,
 * 3 Paytm, 4 Gift card, 5 Store credits; prepaid refunds 4 Gift card, 5 Store credits,
 * 6 Original payment method. So a prepaid order sends 6 and a COD order 5: neither needs bank
 * or UPI details. transfer_details stays `{}` because the docs mark it mandatory for every `R`
 * with no exception for 5 or 6 (GUESS: Shipway accepts it empty). Refunds are made by this app,
 * never by Shipway, so the refund fields only satisfy Shipway's form. `paymentType` is the
 * original order's ('C' COD, 'P' prepaid).
 */
export function returnBody(
  input: ReturnPickupInput,
  returnReasonId: string,
  returnWarehouseId: string,
  now: Date,
  paymentType: 'C' | 'P' = 'P',
): Record<string, unknown> {
  return {
    order_id: input.reference,
    return_order_status: 'R',
    return_reason_id: returnReasonId,
    refund_payment_id: paymentType === 'C' ? '5' : '6',
    transfer_details: {},
    return_warehouse_id: returnWarehouseId,
    products: input.lines.map((l) => ({
      product: l.title.slice(0, 250),
      price: rupees(l.unitPricePaise),
      product_code: l.sku ?? '',
      // Returns call the quantity `amount` (docs' Createreturns sample).
      amount: String(l.quantity),
      discount: '0',
      return_reason_id: returnReasonId,
    })),
    order_total: rupees(input.valuePaise),
    payment_type: paymentType,
    ...addressFields('billing', input.from),
    ...addressFields('shipping', input.from),
    order_weight: String(Math.max(1, Math.round(input.weightGrams || ASSUMED_WEIGHT_GRAMS))),
    ...boxFields(input.dimensionsCm),
    order_date: shipwayDateTime(now),
  }
}

/**
 * Shipway's shipment status codes (docs: GET Orders "Shipment Status Description" and the
 * tracking API's list) reduced to ours. Anything unknown stays `in_transit` or `created`, never
 * a terminal state on a guess. PCAN ("Pickup Cancelled") keeps the parcel booked: Shipway
 * cancels the shipment itself as CAN.
 */
export function mapShipwayStatus(code: string | null | undefined): ShipmentStatus {
  return knownShipwayStatus(code) ?? 'in_transit'
}

/** The code's status, or null for a code we do not know (the scans then decide). */
function knownShipwayStatus(code: string | null | undefined): ShipmentStatus | null {
  const c = (code ?? '').trim().toUpperCase()
  // RDEL is a return delivered back to the store: the reverse AWB's own "delivered".
  if (c === 'DEL' || c === 'RDEL') return 'delivered'
  if (c === 'OFD' || c === 'OOD') return 'out_for_delivery'
  if (c === 'RTO' || c === 'RTD' || c.startsWith('RTO')) return 'rto'
  if (c === 'CAN' || c === 'RCAN') return 'cancelled'
  // PKP "Picked Up" (seen as In transit on #2631, 23 Dec 2026).
  if (c === 'RPKP' || c === 'PKP') return 'picked_up'
  if (['SCH', 'NFI', 'NFIDS', 'PKF', 'PCAN', 'RSCH', 'ROOP', 'RPSH', 'RSMD', 'RPF'].includes(c)) {
    return 'created'
  }
  if (c === 'INT' || c === 'UND') return 'in_transit'
  // Shipway sometimes sends words instead of a code: "Shipment Booked" on #2668 (31 Dec 2026),
  // a booked parcel with no scans that the old fallback showed as In transit.
  // Codes are at most five letters (NFIDS); anything longer, or with a space, is words.
  return /\s/.test(c) || c.length > 5 ? wordStatus(c) : null
}

/** A status sent as words ("Shipment Booked", "In Transit"), or null when the words are unclear. */
function wordStatus(text: string): ShipmentStatus | null {
  const s = text.toLowerCase()
  if (/undelivered|not delivered|attempt/.test(s)) return 'in_transit'
  if (/\brto\b|return(ed)? to (origin|shipper|seller)/.test(s)) return 'rto'
  if (/out for delivery/.test(s)) return 'out_for_delivery'
  if (/delivered/.test(s)) return 'delivered'
  if (/pickup cancel/.test(s)) return 'created'
  if (/cancel/.test(s)) return 'cancelled'
  if (/picked up|pickup done|shipment picked/.test(s)) return 'picked_up'
  if (/booked|manifest|pickup scheduled|pending pickup|not picked|ready to ship/.test(s)) {
    return 'created'
  }
  if (/in transit|in-transit/.test(s)) return 'in_transit'
  return null
}

/** A scan's free-text status ("Out for delivery", "Delivered to consignee") reduced to ours. */
function scanStatus(text: string | undefined, fallback: ShipmentStatus): ShipmentStatus {
  const s = (text ?? '').toLowerCase()
  if (/undelivered|not delivered|attempt/.test(s)) return 'in_transit'
  if (/\brto\b|return(ed)? to (origin|shipper|seller)/.test(s)) return 'rto'
  if (/out for delivery/.test(s)) return 'out_for_delivery'
  if (/delivered/.test(s)) return 'delivered'
  if (/picked up|pickup done|shipment picked/.test(s)) return 'picked_up'
  if (/cancel/.test(s)) return 'cancelled'
  if (/booked|manifest|pickup scheduled|pending/.test(s)) return 'created'
  return fallback === 'created' ? 'created' : 'in_transit'
}

/** One `tracking` answer row as our Tracking, or null when Shipway has no record of the AWB. */
export function readTracking(row: TrackingRow): Tracking | null {
  const details = row.tracking_details
  const waybill = String(row.awb ?? '')
  if (!details || row.error || !waybill) return null
  const known = knownShipwayStatus(details.shipment_status)
  const status = known ?? 'in_transit'
  const events: TrackingEvent[] = (details.tracking_history ?? []).flatMap((h) => {
    const at = courierTimeToIso(h.timestamp)
    if (!at) return []
    const description = [h.status, h.remarks].filter((p) => p?.trim()).join(' - ')
    return [
      {
        at,
        status: scanStatus(h.status, status),
        description: description || 'Scan',
        location: h.location?.trim() || undefined,
      },
    ]
  })
  events.sort((a, b) => a.at.localeCompare(b.at))
  // An unknown code: the newest scan says where the parcel is. With no scan at all the parcel
  // has not been picked up, so it stays booked (`created`), never a guess of "in transit"
  // (#2668, 31 Dec 2026: shown in transit before its pickup, with no scans). The code is
  // logged so it can be added to the list above.
  if (!known && events.length === 0) {
    logger.warn('shipway: unknown shipment_status with no scans, kept as booked', {
      code: details.shipment_status ?? '',
    })
  }
  const latest = known ? status : (events.at(-1)?.status ?? 'created')
  return { waybill, status: latest, events, trackingUrl: details.track_url || undefined }
}

/** The order id and courier Shipway holds an AWB under, from a tracking row. */
export function trackedParcel(
  row: TrackingRow,
): { orderId?: string | undefined; carrierId?: string | undefined } | null {
  const d = row.tracking_details?.shipment_details?.[0]
  if (!d) return null
  return { orderId: d.order_id || undefined, carrierId: d.courier_id || undefined }
}

/** "Shipway Bluedart Express (0.5kg)" → "Bluedart Express (0.5kg)": the courier behind it. */
export const courierName = (raw: string | undefined): string =>
  (raw ?? '').replace(/^shipway\s+/i, '').trim() || 'Shipway courier'

/** A rupee figure Shipway sent as a number or a string, in paise; null when not a number. */
export function paiseOf(v: number | string | undefined): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}
