/** SOURCE OF TRUTH: bookShipwayParcel (one `v2orders` call books a parcel), and the order left in Shipway's panel unbooked when booking fails / WHY: split from `shipway.ts` (the rest of the adapter) so each file stays small; "Send to courier panel when booking fails" (owner, 31 Dec 2026) / WHERE: `ShipwayProvider.createShipment` */
import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  courierOrderRef,
  type PushOrderResult,
} from '@commerce/shipping'
import { isYes, type OrderResponse, orderBody } from './mapping'

/** How many order ids a booking tries when Shipway already holds one (`2471`, `2471-1`, ...). */
const ORDER_ID_TRIES = 3

/** Said when Shipway saved the order but gave no courier answer (no `awb_response`). */
const NO_AWB_ATTEMPT =
  'Shipway saved the order but did not assign a courier or give an AWB. In Shipway, check the wallet balance, that the pickup warehouse is active, and that the chosen courier serves this PIN code and weight.'

/** What booking needs from the provider: its HTTP calls and settings. */
export type ShipwayBookingCalls = {
  id: string
  post: <T>(path: string, body: unknown) => Promise<T>
  /** `Cancelorders`: Shipway orders that have no AWB. */
  cancelOrders: (orderIds: string[]) => Promise<void>
  warehouses: { warehouseId: string; returnWarehouseId: string }
  now: Date
}

/**
 * Shipway's words in an `awb_response` that gave no AWB. The docs only show the success
 * shape; live it answered with no `message`, so look in the other usual places too.
 */
export const awbWords = (r: unknown): string => {
  if (typeof r === 'string') return r.trim()
  if (Array.isArray(r)) return r.map(awbWords).filter(Boolean).join('; ')
  if (!r || typeof r !== 'object') return ''
  const o = r as Record<string, unknown>
  for (const key of ['message', 'msg', 'error_message', 'errors', 'error', 'reason']) {
    const v = o[key]
    if (typeof v === 'string' && v.trim() && !/^(0|1|true|false)$/i.test(v.trim())) return v.trim()
    if (Array.isArray(v) || (v && typeof v === 'object')) {
      const inner = awbWords(v)
      if (inner) return inner
    }
  }
  return ''
}

/** The booking, when Shipway's answer carries an AWB. */
function bookedFrom(data: OrderResponse, orderId: string): CreateShipmentResult | null {
  const awb = data.awb_response?.AWB
  if (awb === undefined || !String(awb).trim()) return null
  const carrierId = data.awb_response?.carrier_id
  const label = data.awb_response?.shipping_url
  return {
    waybill: String(awb).trim(),
    providerRef: orderId,
    labelUrl: label?.startsWith('https://') ? label : undefined,
    ...(carrierId !== undefined && String(carrierId)
      ? { bookedService: { id: String(carrierId) } }
      : {}),
  }
}

/** Shipway's own words for an answer with no AWB, wherever it put them. */
const saidOf = (data: OrderResponse): string =>
  awbWords(data.awb_response) ||
  (isYes(data.success) ? NO_AWB_ATTEMPT : data.message) ||
  'no detail returned'

/** Shipway "updated" an order id it already holds (seen live 23 Dec 2026) and gave no AWB. */
const updatedOnly = (data: OrderResponse): boolean =>
  isYes(data.success) && /updated/i.test(data.message ?? '')

/**
 * One `v2orders` call books the parcel: the order, its AWB and a public label link. The chosen
 * carrier (`serviceId`, the rate card's `carrier_id`) goes as `carrier_id`; empty lets Shipway
 * pick. An order id Shipway already holds moves to the next (`courierOrderRef`).
 *
 * An order waiting in Shipway's panel from an earlier failed try (`input.pushed`) is booked under
 * its own id first. Shipway answers an id it holds by updating that order; with no AWB from that,
 * the next free id is booked and the waiting order is cancelled there (it has no AWB), so the
 * panel never keeps two.
 */
export async function bookShipwayParcel(
  c: ShipwayBookingCalls,
  input: CreateShipmentInput,
): Promise<CreateShipmentResult> {
  const waiting = input.pushed?.externalOrderId
  if (waiting) {
    const data = await send(c, input, waiting)
    const booked = bookedFrom(data, waiting)
    if (booked) return booked
    if (!updatedOnly(data)) return orThrow(await refused(c, input, waiting, data, waiting))
  }
  for (let skip = 0; skip < ORDER_ID_TRIES; skip += 1) {
    const orderId = courierOrderRef(input, skip)
    const data = await send(c, input, orderId)
    const booked = bookedFrom(data, orderId)
    if (booked) {
      if (waiting) await c.cancelOrders([waiting]).catch(() => undefined)
      if (skip === 0) return booked
      return {
        ...booked,
        bookingNote: `Booked as ${orderId} on Shipway (an earlier order id was taken).`,
      }
    }
    // GUESS: Shipway's wording for an order id it already has (docs show "craated already").
    if (!isYes(data.success) && /already|duplicate/i.test(data.message ?? '')) continue
    // Shipway does not refuse an order id it holds: it "updates" that order, and an old cancelled
    // order then never gets an AWB. Book under the next id.
    if (updatedOnly(data)) continue
    return orThrow(await refused(c, input, orderId, data, waiting))
  }
  throw new CourierError(
    'rejected',
    c.id,
    'Shipway already holds every order id tried for this order. Cancel the old one in Shipway, then book again.',
  )
}

/** A refusal is thrown; a booking (the plain push came back with an AWB) is the result. */
function orThrow(outcome: CourierError | CreateShipmentResult): CreateShipmentResult {
  if (outcome instanceof CourierError) throw outcome
  return outcome
}

function send(c: ShipwayBookingCalls, input: CreateShipmentInput, orderId: string) {
  return c.post<OrderResponse>('/v2orders', orderBody(input, orderId, c.warehouses, c.now))
}

/**
 * Why Shipway did not book, as the error to throw. Shipway keeps an order it saved without an
 * AWB (its panel shows why no courier was assigned, and the merchant can assign one there). With
 * "Send to courier panel when booking fails" on, an order Shipway refused outright is sent again
 * without the pickup warehouse or carrier, so it waits in the panel unbooked, and the error says
 * where it is (`held`). One waiting from before (`waiting`) stays the only one.
 */
async function refused(
  c: ShipwayBookingCalls,
  input: CreateShipmentInput,
  orderId: string,
  data: OrderResponse,
  waiting: string | undefined,
): Promise<CourierError | CreateShipmentResult> {
  const said = saidOf(data)
  const keep = input.keepUnbookedOnFailure === true
  if (isYes(data.success)) {
    // A second copy beside the one already waiting goes again; the waiting one is the order.
    if (waiting && waiting !== orderId) await c.cancelOrders([orderId]).catch(() => undefined)
    const kept = waiting ?? orderId
    const answer = JSON.stringify(data).slice(0, 400)
    return new CourierError(
      'rejected',
      c.id,
      `Shipway did not book the parcel: ${said} The order is in Shipway as ${kept}. Shipway answered: ${answer}`,
      { reason: said, ...(keep ? { held: { externalOrderId: kept } } : {}) },
    )
  }
  const sent = !waiting && keep ? await sendUnbooked(c, input, orderId) : null
  if (sent && 'waybill' in sent) return sent
  const held: PushOrderResult | null = waiting ? { externalOrderId: waiting } : sent
  const where =
    held && !waiting ? ` The order is in Shipway as ${held.externalOrderId}, not booked.` : ''
  return new CourierError('rejected', c.id, `Shipway did not book the parcel: ${said}${where}`, {
    reason: said,
    ...(held && keep ? { held } : {}),
  })
}

/**
 * GUESS (Shipway's docs call `v2orders` with `warehouse_id` "Push order with label generation";
 * without the warehouse and carrier it is their plain order push, untried live): the order goes
 * to Shipway's panel with the real box and weight and no AWB. Null when Shipway refuses that too.
 * Should it answer with an AWB after all, that is the booking, so no AWB goes unrecorded.
 */
async function sendUnbooked(
  c: ShipwayBookingCalls,
  input: CreateShipmentInput,
  orderId: string,
): Promise<PushOrderResult | CreateShipmentResult | null> {
  const {
    warehouse_id: _warehouse,
    return_warehouse_id: _returnWarehouse,
    carrier_id: _carrier,
    ...body
  } = orderBody(input, orderId, c.warehouses, c.now)
  try {
    const data = await c.post<OrderResponse>('/v2orders', body)
    if (!isYes(data.success)) return null
    return bookedFrom(data, orderId) ?? { externalOrderId: orderId }
  } catch {
    return null
  }
}
