/**
 * The shipment id of an order RapidShyp just created with no courier (see booking.ts): read
 * tolerantly from the Create Order answer, else from Approve Order, else from Track Order.
 */

import type { CreateShipmentInput } from '@commerce/shipping'
import type { BookingCalls } from './booking'

type CreatedShipment = { shipmentId?: string | number; shipment_id?: string | number }

export type CreateOrderOnlyResponse = CreatedShipment & {
  status?: string
  remarks?: string
  order_id?: string | number
  /** Documented as a list with no field detail; read tolerantly (one object, or ids on top). */
  shipment?: CreatedShipment[] | CreatedShipment
}

const APPROVE_ORDERS = '/rapidshyp/apis/v1/approve_orders'

/** The shipment id out of a Create Order answer, wherever it sits. */
export function createdShipmentId(r: CreateOrderOnlyResponse): string | undefined {
  const list = Array.isArray(r.shipment) ? r.shipment : r.shipment ? [r.shipment] : []
  const id = list[0]?.shipmentId ?? list[0]?.shipment_id ?? r.shipmentId ?? r.shipment_id
  return id != null && String(id) !== '' ? String(id) : undefined
}

/** The first `shipment_id` / `shipmentId` anywhere in an answer (lists and nested objects too). */
function anyShipmentId(value: unknown, depth = 0): string | undefined {
  if (depth > 4 || value === null || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = anyShipmentId(item, depth + 1)
      if (id) return id
    }
    return undefined
  }
  const o = value as Record<string, unknown>
  for (const key of ['shipment_id', 'shipmentId']) {
    const v = o[key]
    if ((typeof v === 'string' && v !== '') || typeof v === 'number') return String(v)
  }
  for (const v of Object.values(o)) {
    const id = anyShipmentId(v, depth + 1)
    if (id) return id
  }
  return undefined
}

/**
 * Approve Order for an order just created with no courier. RapidShyp support (16 Nov 2026):
 * "After using the create_order API, use the approve order API. In the response payload, you can
 * find the shipment ID." Their docs page shows only `{ status, remark }`, so the id is read from
 * wherever it sits, and a failed approve is reported, not thrown: Track Order is asked next.
 */
export async function approveForShipmentId(
  calls: BookingCalls,
  orderRef: string,
): Promise<{ id: string | undefined; said: string }> {
  try {
    const r = await calls.post<unknown>(APPROVE_ORDERS, {
      order_id: [orderRef],
      store_name: calls.config.storeName,
    })
    const id = anyShipmentId(r)
    return { id, said: id ? '' : JSON.stringify(r ?? null).slice(0, 120) }
  } catch (error) {
    return {
      id: undefined,
      said: `failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

/** Seconds between Track Order lookups for a new order's shipment id: it can take a moment. */
// Track Order answers "not found" until an AWB exists (seen 14 Nov 2026), so one quick ask.
const SHIPMENT_LOOKUP_WAITS_MS = [0]

/** The shipment id of an order just created: from its answer, else from Track Order. */
export async function shipmentIdOf(
  calls: BookingCalls,
  input: CreateShipmentInput,
  result: CreateOrderOnlyResponse,
  orderRef: string,
): Promise<{ id: string | undefined; said: string }> {
  const direct = createdShipmentId(result)
  if (direct) return { id: direct, said: '' }
  const wait = calls.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let said = 'not asked'
  for (const ms of SHIPMENT_LOOKUP_WAITS_MS) {
    if (ms > 0) await wait(ms)
    const found = await calls
      .findShipmentId(orderRef, { phone: input.to.phone, email: input.to.email })
      .catch((error: unknown) => ({
        id: undefined,
        said: `failed: ${error instanceof Error ? error.message : String(error)}`,
      }))
    if (found.id) return found
    said = found.said
  }
  return { id: undefined, said }
}
