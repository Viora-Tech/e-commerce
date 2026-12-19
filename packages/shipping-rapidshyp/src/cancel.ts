/**
 * How RapidShyp cancels a booked shipment (`RapidshypProvider.cancel`).
 *
 * WHY DEALLOCATE FIRST (12 Dec 2026, order 2576, Blue Dart AWB 90768486933, pickup requested):
 * `cancel_order` on an order with an AWB came back "Unable to Process cancellation at courier
 * end . Please try again after some time". RapidShyp's own panel has no Cancel for such an order,
 * only "Deallocate courier"; after the owner deallocated there, our cancel went through. So a
 * shipment with an AWB is freed first with De-allocate Shipment, then cancelled.
 *
 * De-allocate Shipment (docs.rapidshyp.com, Forward B2C > Shipments > POST De-allocate Shipment,
 * read 12 Dec 2026): `POST /rapidshyp/apis/v1/de_allocate_shipment`, body
 * `{ orderId, shipmentId }` (both required strings; it takes the shipment id, not the AWB),
 * success `{ status: true, remarks: "Shipment successfully de-allocated." }`. No error sample is
 * documented, so a refusal is read as `status` not true, or a 4xx with a remark.
 *
 * The stored shipment keeps RapidShyp's order id (`providerRef`) and the AWB, not the shipment
 * id, so the shipment id is looked up with Track Order by AWB first.
 *
 *  - deallocated, or RapidShyp says it is already free / has no AWB: `cancel_order`;
 *  - deallocate (or the lookup) failed otherwise: `cancel_order` is still tried once; if that
 *    fails too, one message names both remarks and tells staff to deallocate in the panel;
 *  - RapidShyp answers that it cannot track the AWB (`UNTRACKED`): most often the shipment was
 *    already cancelled in its panel (AWB 90775800570, 19 Dec 2026), so staff are pointed to
 *    "Already cancelled on the courier's app". It stays a refusal, because a live parcel during a
 *    tracking outage gets the same answer;
 *  - no AWB, or no RapidShyp order id (booking's own clean-up, a pushed order, an old shipment
 *    stored without `providerRef`): `cancel_order` only, as before.
 */
import { CourierError } from '@commerce/shipping'
import { shipmentForAwb, type TrackOrderResponse } from './track'

type StatusRemarks = { status?: boolean | string; remarks?: string }

export type CancelCalls = {
  provider: string
  storeName: string
  post: <T>(path: string, body: unknown) => Promise<T>
}

/** What a failed call said: the courier's remark when there is one, else the error message. */
function remarkOf(error: unknown): string {
  if (error instanceof CourierError) return error.reason || error.message
  return error instanceof Error ? error.message : String(error)
}

const ok = (status: boolean | string | undefined) =>
  status === true || String(status).toUpperCase() === 'SUCCESS'

/** "Already de-allocated", "AWB not assigned", "no AWB": nothing to free, so go on to cancel. */
export const ALREADY_FREE =
  /already\s*(de-?\s*allocated|unassigned|cancel)|not\s*(assigned|allocated)|no\s*awb|awb\s*not\s*(found|assigned)/i

/** RapidShyp or the courier could not track the AWB: cancelled already, or tracking is down. */
const UNTRACKED = /tracking data not found|found no shipment for awb|tracking service/i

/** The choice in the admin's cancel box (`apps/admin/src/data/shipments.ts` › `marked`). */
const ALREADY_CANCELLED_CHOICE = 'Already cancelled on the courier’s app'

/** Cancel Order by RapidShyp's order id; throws `rejected` with its remark when refused. */
async function cancelOrder(calls: CancelCalls, orderId: string): Promise<void> {
  const result = await calls.post<StatusRemarks>('/rapidshyp/apis/v1/cancel_order', {
    orderId,
    storeName: calls.storeName,
  })
  if (!ok(result.status)) {
    throw new CourierError(
      'rejected',
      calls.provider,
      `RapidShyp did not cancel the order: ${result.remarks || 'no detail returned'}`,
      { reason: result.remarks || undefined },
    )
  }
}

/** Track Order by AWB, for the shipment id De-allocate Shipment needs. */
async function shipmentIdForAwb(calls: CancelCalls, awb: string): Promise<string> {
  const data = await calls.post<TrackOrderResponse>('/rapidshyp/apis/v1/track_order', { awb })
  const details = data.records?.flatMap((r) => r.shipment_details ?? []) ?? []
  const id = shipmentForAwb(details, awb)?.shipment_id
  if (!id) throw new Error(`Track Order found no shipment for AWB ${awb}`)
  return String(id)
}

/** Frees the AWB. Resolves with null when freed or already free, else with what RapidShyp said. */
async function deallocate(
  calls: CancelCalls,
  orderId: string,
  awb: string,
): Promise<string | null> {
  try {
    const shipmentId = await shipmentIdForAwb(calls, awb)
    const result = await calls.post<StatusRemarks>('/rapidshyp/apis/v1/de_allocate_shipment', {
      orderId,
      shipmentId,
    })
    if (ok(result.status)) return null
    const remark = result.remarks || 'no detail returned'
    return ALREADY_FREE.test(remark) ? null : remark
  } catch (error) {
    const remark = remarkOf(error)
    return ALREADY_FREE.test(remark) ? null : remark
  }
}

/**
 * Cancel a RapidShyp order, freeing its AWB first when the shipment has one (see the top of
 * this file). `orderId` is RapidShyp's order id (or, for an old shipment, the AWB itself).
 */
export async function cancelRapidshypShipment(
  calls: CancelCalls,
  orderId: string,
  ref?: { waybill: string; providerRef?: string | null | undefined },
): Promise<void> {
  const awb = ref?.waybill?.trim()
  const hasOrderId = Boolean(ref?.providerRef) && orderId !== awb
  if (!awb || !hasOrderId) return cancelOrder(calls, orderId)

  const notFreed = await deallocate(calls, orderId, awb)
  if (notFreed === null) return cancelOrder(calls, orderId)

  try {
    await cancelOrder(calls, orderId)
  } catch (error) {
    const cancelSaid = remarkOf(error)
    const advice =
      UNTRACKED.test(notFreed) || UNTRACKED.test(cancelSaid)
        ? `If you already cancelled it in RapidShyp, choose "${ALREADY_CANCELLED_CHOICE}" in the cancel box. If not, deallocate it in the RapidShyp panel, then cancel again.`
        : 'Deallocate it in the RapidShyp panel, then cancel again.'
    throw new CourierError(
      'rejected',
      calls.provider,
      `RapidShyp could not free AWB ${awb} (${notFreed}). ${advice} RapidShyp's cancel said: ${cancelSaid}`,
      { reason: `de_allocate_shipment: ${notFreed}; cancel_order: ${cancelSaid}`, cause: error },
    )
  }
}
