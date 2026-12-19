/**
 * The last steps of every RapidShyp booking (`./booking`, `./existing`): pickup and label once a
 * shipment has its AWB, and the picked courier's name for staff messages.
 */

import type { CreateShipmentInput, CreateShipmentResult } from '@commerce/shipping'
import type { BookingCalls } from './booking'
import { pickupMovedAwb, pickupTaken } from './pickup'

/** An AWB put on a shipment, and the courier RapidShyp put it with (it may not be the one asked). */
export type AssignedAwb = {
  awb: string
  courierCode?: string | undefined
  courierName?: string | undefined
  /** The weight RapidShyp applied, as it wrote it (unit not documented, see `./weight`). */
  appliedWeight?: unknown
}

/** The rate row's name without the aggregator in brackets: "Amazon Shipping Surface". */
const ownName = (label: string | undefined) =>
  label?.replace(/\s*\(rapidshyp\)\s*$/i, '').trim() || undefined

/**
 * The picked courier as the merchant saw it, for messages. With no name passed in, never the
 * bare code ("courier 8001", #2580): the caller looks the name up first (`pickedCourier`).
 */
export const courierName = (input: CreateShipmentInput) =>
  ownName(input.serviceLabel) ||
  (input.serviceId ? `the courier you picked (RapidShyp code ${input.serviceId})` : 'a courier')

/** The picked courier's name and price, for a refusal message. */
export type PickedCourier = { name: string; pricePaise?: number | undefined }

/**
 * The picked courier's name and (when `wantPrice`) its price: from the booking itself, else from
 * RapidShyp's serviceability list for this parcel's route (`courierQuote`), asked only on a
 * refusal and only for what is missing. A failed lookup leaves the message without it.
 */
export async function pickedCourier(
  calls: Pick<BookingCalls, 'courierQuote'>,
  input: CreateShipmentInput,
  wantPrice = false,
): Promise<PickedCourier> {
  const label = ownName(input.serviceLabel)
  const price = input.quotedPricePaise
  const missing = !label || (wantPrice && price == null)
  const found =
    missing && input.serviceId && calls.courierQuote
      ? await calls.courierQuote(input, input.serviceId).catch(() => undefined)
      : undefined
  const name = label || found?.name || courierName(input)
  const pricePaise = price ?? found?.pricePaise
  return { name, ...(pricePaise != null ? { pricePaise } : {}) }
}

/**
 * Pickup and label for a booked shipment, each best-effort: neither undoes the booking. What comes
 * back says what RapidShyp did, not what was asked: the courier it booked (assign or wrapper
 * answer) and whether the pickup is scheduled (wrapper flag or schedule_pickup SUCCESS, 22 Nov).
 */
export async function finishBooking(
  calls: BookingCalls,
  shipmentId: string,
  assigned: AssignedAwb,
  done: {
    orderRef: string
    labelUrl?: string | undefined
    pickupScheduled?: boolean
    /** A line for the order's timeline (`./weight` `bookedWeightNote`). */
    note?: string | undefined
  },
): Promise<CreateShipmentResult> {
  // Refused, the parcel stays in Booked and Create pickup asks again (`./pickup`). Taken, it may
  // come on a new AWB (#2503, 28 Nov 2026): that one is the parcel's now.
  const pickup = done.pickupScheduled
    ? undefined
    : await calls.schedulePickup(shipmentId, assigned.awb).catch(() => undefined)
  const pickupScheduled = done.pickupScheduled === true || pickupTaken(pickup)
  const moved = pickupMovedAwb(pickup, assigned.awb)
  const given = done.labelUrl || (await calls.generateLabel([shipmentId]).catch(() => undefined))
  // Only a real link is kept. With none, the label is asked for when printed (`getLabel`).
  const labelUrl = given && /^https:\/\//i.test(given) ? given : undefined
  const booked =
    assigned.courierCode || assigned.courierName
      ? {
          bookedService: {
            ...(assigned.courierCode ? { id: assigned.courierCode } : {}),
            ...(assigned.courierName ? { label: assigned.courierName } : {}),
          },
        }
      : {}
  // cancel_order takes this order id: the one sent (`2471`), or RapidShyp's echo of it.
  return {
    waybill: moved ?? assigned.awb,
    ...(moved ? { awbChangedFrom: assigned.awb } : {}),
    providerRef: done.orderRef,
    ...(labelUrl ? { labelUrl } : { labelViaProvider: true }),
    ...booked,
    ...(pickupScheduled ? { pickupScheduled: true } : {}),
    ...(done.note ? { bookingNote: done.note } : {}),
  }
}
