/**
 * A picked courier for an order RapidShyp already holds under our number: an earlier booking left
 * it there, so it is found and booked, never copied (`2529-2`) and never cancelled.
 *
 * Lookups, first answer wins:
 *  1. Get Order Info (`./order-info`): shows the order however far it got, approved with no AWB
 *     included (order 2529, 1 Dec 2026, which Track Order could not see);
 *  2. Track Order by order id (`findShipmentId`), when Get Order Info failed or had no shipment;
 *  3. Approve Order, which answers with the shipment id for an order not yet approved; "already
 *     approved" with no id means Get Order Info is asked once more.
 *
 * Update Order (the package) runs BEFORE Approve Order: on 1 Dec it was refused (HTTP 400) right
 * after an approve, which left order 2529 approved on RapidShyp with no AWB and every rebook stuck.
 * Refused before the approve, the order stays as it was. Update Order's answer can carry the
 * shipment id too (`updated_shipment_details`).
 *
 * Already on an AWB: that AWB is the booking. Cancelled there, not found, or the courier refused:
 * staff are told what to do on RapidShyp, with what each call said in the error's reason.
 */

import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
  courierOrderRef,
} from '@commerce/shipping'
import type { BookingCalls } from './booking'
import { type AssignedAwb, courierName, finishBooking } from './finish'
import { lookUpOrderInfo, type OrderInfo } from './order-info'
import { updatePushedPackage } from './package'
import { approveForShipmentId } from './shipment-id'
import type { FoundShipment } from './track'

/** RapidShyp's words for an order it has cancelled (a status, or a refusal remark). */
const CANCELLED_REMARK = /cancel/i
/** Approve Order's refusal for an order approved before: `"Order/list already approved"`. */
const ALREADY_APPROVED = /already approved/i
/** An order status that says the order still waits for its approve (not seen live yet). */
const NOT_APPROVED = /pending|unapproved|unprocessed|^new|created/i

const failed = (error: unknown) =>
  `failed: ${error instanceof Error ? error.message : String(error)}`

/** Find the order an earlier booking left on RapidShyp and put the picked courier on it. */
export async function bookExisting(
  calls: BookingCalls,
  input: CreateShipmentInput,
  courierCode: string,
  remark: string | undefined,
): Promise<CreateShipmentResult> {
  const ref = courierOrderRef(input)
  const said = [`create_order: ${remark ?? ''}`]
  const info = await lookUpOrderInfo(calls, ref)
  said.push(`get_orders_info: ${info.said || `shipment ${info.id}, ${info.orderStatus ?? ''}`}`)
  let found: FoundShipment = info
  if (!info.id && !info.cancelled) {
    found = await calls
      .findShipmentId(ref, { phone: input.to.phone, email: input.to.email })
      .catch((error: unknown): FoundShipment => ({ id: undefined, said: failed(error) }))
    said.push(`track_order: ${found.said || `shipment ${found.id}`}`)
  }
  const settled = settledThere(calls, ref, found, said)
  if (settled) return settled

  // The order still has the package of the earlier booking: it ships, and bills, as this one.
  // Asked before any approve, so a refusal leaves the order as it was.
  const updated = await updatePushedPackage(
    calls.post,
    calls.provider,
    calls.config.storeName,
    ref,
    input,
  )
  let shipmentId = found.id ?? updated
  if (!found.id || NOT_APPROVED.test(info.orderStatus ?? '')) {
    const approved = await approveForShipmentId(calls, ref)
    said.push(`approve_orders: ${approved.said || `shipment ${approved.id}`}`)
    shipmentId = shipmentId ?? approved.id
    if (!shipmentId && ALREADY_APPROVED.test(approved.said)) {
      const again: OrderInfo = await lookUpOrderInfo(calls, ref)
      said.push(`get_orders_info after approve: ${again.said || `shipment ${again.id}`}`)
      const settledAgain = settledThere(calls, ref, again, said)
      if (settledAgain) return settledAgain
      shipmentId = again.id
    }
    if (!shipmentId) {
      const why = said.join('; ')
      throw CANCELLED_REMARK.test(approved.said)
        ? cancelledThere(calls, ref, why)
        : alreadyThere(calls, input, why)
    }
  }
  if (!shipmentId) throw alreadyThere(calls, input, said.join('; '))
  return assignThere(calls, input, ref, shipmentId, courierCode, said.join('; '))
}

/**
 * What a lookup settles on its own: cancelled there (thrown), or already on an AWB (that booking
 * comes back). Null when the courier still has to be put on.
 */
function settledThere(
  calls: BookingCalls,
  ref: string,
  found: FoundShipment,
  said: string[],
): Promise<CreateShipmentResult> | null {
  if (found.cancelled) {
    throw cancelledThere(calls, ref, `${said.join('; ')}; shipment ${found.id ?? ''} cancelled`)
  }
  if (found.id && found.awb)
    return alreadyBooked(calls, ref, { ...found, id: found.id, awb: found.awb })
  return null
}

/** `assign_awb` with the picked courier; a refusal sends staff to RapidShyp, nothing cancelled. */
async function assignThere(
  calls: BookingCalls,
  input: CreateShipmentInput,
  ref: string,
  shipmentId: string,
  courierCode: string,
  why: string,
): Promise<CreateShipmentResult> {
  let assigned: AssignedAwb
  try {
    assigned = await calls.assignAwb(shipmentId, courierCode)
  } catch (error) {
    // No answer at all (timeout, outage, auth) keeps its own kind, as for any booking.
    if (!(error instanceof CourierError)) throw error
    if (error.kind !== 'rejected' && error.reason === undefined) throw error
    const refusal = error.reason?.trim() || error.message
    throw CANCELLED_REMARK.test(refusal)
      ? cancelledThere(calls, ref, `${why}; assign_awb: ${refusal}`)
      : alreadyThere(calls, input, `${why}; assign_awb: ${refusal}`, error)
  }
  return finishBooking(calls, shipmentId, assigned, { orderRef: ref })
}

/**
 * The order an earlier booking left on RapidShyp already has an AWB: that is the booking, nothing
 * is booked again and no pickup is asked for (Create pickup does that if it is not on one). With
 * no courier name from the lookup, staff are given the AWB to add by hand instead.
 */
async function alreadyBooked(
  calls: BookingCalls,
  ref: string,
  found: FoundShipment & { id: string; awb: string },
): Promise<CreateShipmentResult> {
  if (!found.courierName) {
    throw new CourierError(
      'rejected',
      calls.provider,
      `Order ${ref} is already booked on RapidShyp from an earlier booking, on AWB ${found.awb}, but RapidShyp did not say which courier. Check order ${ref} in RapidShyp (Orders, search ${ref}), then add AWB ${found.awb} here with Ship › Shipped yourself.`,
      { reason: `shipment ${found.id}, AWB ${found.awb}, no courier name` },
    )
  }
  const given = await calls.generateLabel([found.id]).catch(() => undefined)
  const labelUrl = given && /^https:\/\//i.test(given) ? given : undefined
  return {
    waybill: found.awb,
    providerRef: ref,
    ...(labelUrl ? { labelUrl } : { labelViaProvider: true }),
    bookedService: { label: found.courierName },
  }
}

/** The order with this number is cancelled on RapidShyp: say so, and make no second copy. */
function cancelledThere(calls: BookingCalls, ref: string, reason: string): CourierError {
  return new CourierError(
    'rejected',
    calls.provider,
    `Order ${ref} is on RapidShyp from an earlier booking but cancelled there, so it cannot be booked again under ${ref}, and we did not make a second copy. Book it in RapidShyp, then add its AWB here with Ship › Shipped yourself.`,
    { reason },
  )
}

/** The order is on RapidShyp but we could not put the courier on it: the merchant does, there. */
function alreadyThere(
  calls: BookingCalls,
  input: CreateShipmentInput,
  reason: string | undefined,
  cause?: unknown,
): CourierError {
  const ref = courierOrderRef(input)
  return new CourierError(
    'rejected',
    calls.provider,
    `Order ${ref} is already on RapidShyp from an earlier booking. Open order ${ref} in RapidShyp (Orders, search ${ref}) and assign ${courierName(input)} there, then add its AWB here with Ship › Shipped yourself.`,
    { reason, cause },
  )
}
