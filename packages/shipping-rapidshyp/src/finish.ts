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
}

/** The picked courier as the merchant saw it, for messages. */
export const courierName = (input: CreateShipmentInput) =>
  input.serviceLabel?.trim() || (input.serviceId ? `courier ${input.serviceId}` : 'a courier')

/**
 * Pickup and label for a booked shipment, each best-effort: neither undoes the booking. What comes
 * back says what RapidShyp did, not what was asked: the courier it booked (assign or wrapper
 * answer) and whether the pickup is scheduled (wrapper flag or schedule_pickup SUCCESS, 22 Nov).
 */
export async function finishBooking(
  calls: BookingCalls,
  shipmentId: string,
  assigned: AssignedAwb,
  done: { orderRef: string; labelUrl?: string | undefined; pickupScheduled?: boolean },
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
  }
}
