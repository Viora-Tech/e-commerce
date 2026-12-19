/**
 * A picked courier for an order RapidShyp already holds under our number: an earlier booking left
 * it there, so it is found and booked, never copied while it lives and never cancelled.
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
 * Already on a live AWB: that AWB is the booking, no second copy. Cancelled there (in the
 * RapidShyp panel, or a half-failed booking), or not there although Get Order Info answered: the
 * id is spent, since RapidShyp keeps an order id forever, so `RefTaken` comes back and booking
 * tries the next suffix (`2580-1`, owner 12 Dec 2026). The courier refused, or no lookup answered:
 * staff are told what to do on RapidShyp, with what each call said in the error's reason.
 */

import {
  CourierError,
  type CreateShipmentInput,
  type CreateShipmentResult,
} from '@commerce/shipping'
import type { BookingCalls } from './booking'
import { type AssignedAwb, finishBooking, pickedCourier } from './finish'
import { lookUpOrderInfo, type OrderInfo } from './order-info'
import { updatePushedPackage } from './package'
import { approveForShipmentId } from './shipment-id'
import type { FoundShipment } from './track'
import { mentionsWallet, walletAdvice } from './wallet'
import { bookedWeightNote, checkWeight } from './weight'

/**
 * The order id is RapidShyp's already but holds no live booking (cancelled there, or not found):
 * booking moves on to the next suffix. `said` is what the lookups answered.
 */
export type RefTaken = { taken: true; ref: string; cancelled: boolean; said: string }

const taken = (ref: string, cancelled: boolean, said: string): RefTaken => ({
  taken: true,
  ref,
  cancelled,
  said,
})

/** Whether a lookup gave the id up (`RefTaken`) rather than a booking. */
export const isRefTaken = (x: CreateShipmentResult | RefTaken): x is RefTaken => 'taken' in x

/** RapidShyp's words for an order it has cancelled (a status, or a refusal remark). */
const CANCELLED_REMARK = /cancel/i
/** Approve Order's refusal for an order approved before: `"Order/list already approved"`. */
const ALREADY_APPROVED = /already approved/i
/** An order status that says the order still waits for its approve (not seen live yet). */
const NOT_APPROVED = /pending|unapproved|unprocessed|^new|created/i

const failed = (error: unknown) =>
  `failed: ${error instanceof Error ? error.message : String(error)}`

/** Find the order an earlier booking left on RapidShyp under `ref` and put the picked courier on it. */
export async function bookExisting(
  calls: BookingCalls,
  input: CreateShipmentInput,
  ref: string,
  courierCode: string,
  remark: string | undefined,
): Promise<CreateShipmentResult | RefTaken> {
  const said = [`create_order: ${remark ?? ''}`]
  const info = await lookUpOrderInfo(calls, ref)
  // Get Order Info answered (not a failed call): what it showed can be trusted to say "not there".
  const infoAnswered = !info.said.startsWith('failed')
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
      if (CANCELLED_REMARK.test(approved.said)) return taken(ref, true, why)
      // Half-failed: RapidShyp holds the id but shows no order to book, and nothing live on it.
      if (infoAnswered) return taken(ref, false, why)
      throw await alreadyThere(calls, input, ref, why)
    }
  }
  if (!shipmentId) throw await alreadyThere(calls, input, ref, said.join('; '))
  return assignThere(calls, input, ref, shipmentId, courierCode, said.join('; '))
}

/**
 * No courier picked (the wrapper) and `ref` is taken: a live booking under it (an AWB, not
 * cancelled) is the booking, never copied; anything else gives the id up for the next suffix.
 */
export async function liveOrTaken(
  calls: BookingCalls,
  input: CreateShipmentInput,
  ref: string,
  remark: string | undefined,
): Promise<CreateShipmentResult | RefTaken> {
  const said = [`wrapper: ${remark ?? ''}`]
  const info = await lookUpOrderInfo(calls, ref)
  said.push(`get_orders_info: ${info.said || `shipment ${info.id}, ${info.orderStatus ?? ''}`}`)
  let found: FoundShipment = info
  if (!info.awb && !info.cancelled) {
    found = await calls
      .findShipmentId(ref, { phone: input.to.phone, email: input.to.email })
      .catch((error: unknown): FoundShipment => ({ id: undefined, said: failed(error) }))
    said.push(`track_order: ${found.said || `shipment ${found.id}`}`)
  }
  if (!found.cancelled && found.id && found.awb) {
    return alreadyBooked(calls, ref, { ...found, id: found.id, awb: found.awb })
  }
  return taken(ref, Boolean(found.cancelled || info.cancelled), said.join('; '))
}

/**
 * What a lookup settles on its own: cancelled there (the id is spent: `RefTaken`), or already on
 * an AWB (that booking comes back). Null when the courier still has to be put on.
 */
function settledThere(
  calls: BookingCalls,
  ref: string,
  found: FoundShipment,
  said: string[],
): Promise<CreateShipmentResult | RefTaken> | null {
  if (found.cancelled) {
    return Promise.resolve(
      taken(ref, true, `${said.join('; ')}; shipment ${found.id ?? ''} cancelled`),
    )
  }
  if (found.id && found.awb)
    return alreadyBooked(calls, ref, { ...found, id: found.id, awb: found.awb })
  return null
}

/**
 * `assign_awb` with the picked courier; a refusal sends staff to RapidShyp, nothing cancelled.
 * The weight is checked first (`./weight`): the package was set a moment ago, so it is not set
 * again, and an order still too heavy is left for staff to cancel (the next booking then goes
 * under the next order id).
 */
async function assignThere(
  calls: BookingCalls,
  input: CreateShipmentInput,
  ref: string,
  shipmentId: string,
  courierCode: string,
  why: string,
): Promise<CreateShipmentResult | RefTaken> {
  const weighed = await checkWeight(calls, input, ref, shipmentId, {
    packageSet: true,
    leave: async () => cancelItThere(ref),
  })
  let assigned: AssignedAwb
  try {
    assigned = await calls.assignAwb(shipmentId, courierCode)
  } catch (error) {
    // No answer at all (timeout, outage, auth) keeps its own kind, as for any booking.
    if (!(error instanceof CourierError)) throw error
    if (error.kind !== 'rejected' && error.reason === undefined) throw error
    const refusal = error.reason?.trim() || error.message
    if (CANCELLED_REMARK.test(refusal)) return taken(ref, true, `${why}; assign_awb: ${refusal}`)
    throw await alreadyThere(calls, input, ref, `${why}; assign_awb: ${refusal}`, error, refusal)
  }
  const note = bookedWeightNote(assigned.appliedWeight, input, ref, weighed.note)
  return finishBooking(calls, shipmentId, assigned, { orderRef: ref, note })
}

/** An order that was on RapidShyp before this booking: staff cancel it, the booking never does. */
export const cancelItThere = (ref: string) =>
  `Cancel order ${ref} in RapidShyp: it was there before this booking, so we left it.`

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

/**
 * The order is on RapidShyp but we could not put the courier on it: the merchant does, there.
 * A refusal that points at the wallet (`refusal`, Assign AWB's remark) says so first.
 */
async function alreadyThere(
  calls: BookingCalls,
  input: CreateShipmentInput,
  ref: string,
  reason: string | undefined,
  cause?: unknown,
  refusal?: string,
): Promise<CourierError> {
  const courier = await pickedCourier(calls, input, mentionsWallet(refusal))
  const wallet = walletAdvice(refusal, courier.pricePaise)
  return new CourierError(
    'rejected',
    calls.provider,
    wallet
      ? `RapidShyp would not book ${courier.name} on order ${ref}, which an earlier booking left there. ${wallet} (${refusal})`
      : `Order ${ref} is already on RapidShyp from an earlier booking. Open order ${ref} in RapidShyp (Orders, search ${ref}) and assign ${courier.name} there, then add its AWB here with Ship › Shipped yourself.`,
    { reason, cause },
  )
}
