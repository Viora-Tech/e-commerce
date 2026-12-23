/**
 * Create pickup on Shipway for booked parcels. Shipway's `createpickup` takes one carrier, one
 * payment type and our order ids, and wants the orders "Processing or manifested", so:
 *
 *  1. `Createmanifest` for the parcels' order ids (best-effort: already-manifested orders are fine);
 *  2. each AWB's carrier and order id from one `tracking` call;
 *  3. each order's payment type from GET Orders (GUESS: not on the tracking answer);
 *  4. one `createpickup` per carrier and payment type.
 *
 * Shipway's docs show only refusals for `createpickup` (`error: 1` with a message), so success
 * is read as "no error flag"; the pickup id field is a GUESS (`pickup_id`).
 */
import {
  CourierError,
  type SchedulePickupInput,
  type SchedulePickupResult,
} from '@commerce/shipping'
import { isYes, type PickupResponse, type TrackingRow, trackedParcel } from './mapping'

/**
 * Shipway assigns pickups itself on accounts like ours: before 11 AM for today, else tomorrow
 * (Shipway's team to the owner, 23 Dec 2026). Its `createpickup` then refuses with this wording,
 * which is not a failure.
 */
const AUTO_PICKUP = /didn'?t create pickup|contact administrator/i
const AUTO_PICKUP_ID = 'Assigned by Shipway automatically'

export type PickupCalls = {
  provider: string
  warehouseId: string
  returnWarehouseId: string
  manifest: (orderIds: string[]) => Promise<string | undefined>
  trackingRows: (awbs: string[]) => Promise<TrackingRow[]>
  orderPaymentType: (orderId: string) => Promise<'C' | 'P'>
  post: <T>(path: string, body: unknown) => Promise<T>
}

type Parcel = { awb: string; orderId: string; carrierId: string }

export async function scheduleShipwayPickups(
  calls: PickupCalls,
  input: SchedulePickupInput,
): Promise<SchedulePickupResult> {
  const asked = input.parcels ?? []
  if (asked.length === 0) {
    throw new CourierError('rejected', calls.provider, 'Pick the Shipway parcels to collect.')
  }
  const rows = await calls.trackingRows(asked.map((p) => p.waybill))
  const byAwb = new Map(rows.map((r) => [String(r.awb ?? ''), trackedParcel(r)]))
  const parcels: Parcel[] = []
  const missing: string[] = []
  for (const p of asked) {
    const t = byAwb.get(p.waybill)
    const orderId = p.providerRef?.trim() || t?.orderId
    if (!orderId || !t?.carrierId) missing.push(p.waybill)
    else parcels.push({ awb: p.waybill, orderId, carrierId: t.carrierId })
  }
  if (parcels.length === 0) {
    throw new CourierError(
      'rejected',
      calls.provider,
      `Shipway did not find these AWBs: ${missing.join(', ')}.`,
    )
  }

  await calls.manifest(parcels.map((p) => p.orderId)).catch(() => undefined)

  const groups = new Map<string, { carrierId: string; payment: 'C' | 'P'; orderIds: string[] }>()
  for (const p of parcels) {
    const payment = await calls.orderPaymentType(p.orderId).catch(() => 'P' as const)
    const key = `${p.carrierId}:${payment}`
    const group = groups.get(key) ?? { carrierId: p.carrierId, payment, orderIds: [] }
    group.orderIds.push(p.orderId)
    groups.set(key, group)
  }

  const ids: string[] = []
  const refused: string[] = []
  let auto = false
  for (const g of groups.values()) {
    const data = await calls.post<PickupResponse>('/createpickup/', {
      pickup_date: input.date,
      pickup_time: input.timeFrom,
      office_close_time: input.timeTo ?? '18:00',
      package_count: String(g.orderIds.length),
      carrier_id: g.carrierId,
      warehouse_id: calls.warehouseId,
      return_warehouse_id: calls.returnWarehouseId,
      payment_type: g.payment,
      order_ids: g.orderIds,
    })
    if (isYes(data.error) || data.error === true || data.success === false) {
      if (AUTO_PICKUP.test(data.message ?? '')) {
        auto = true
        continue
      }
      refused.push(data.message || 'no detail returned')
      continue
    }
    if (data.pickup_id !== undefined && String(data.pickup_id)) ids.push(String(data.pickup_id))
  }
  if (refused.length > 0 && refused.length === groups.size) {
    throw new CourierError(
      'rejected',
      calls.provider,
      `Shipway did not book the pickup: ${refused.join(' | ')}`,
      { reason: refused.join(' | ') },
    )
  }
  return {
    providerPickupId: ids.join(', ') || (auto ? AUTO_PICKUP_ID : `shipway-${input.date}`),
  }
}
