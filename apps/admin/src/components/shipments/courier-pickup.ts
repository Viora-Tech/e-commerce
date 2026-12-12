/**
 * WHAT:  which pickup actions the admin offers for a parcel whose courier schedules its own
 *        pickup at booking (RapidShyp: the row's `pickupByCourier` carries the courier's name).
 * WHY:   that pickup can't be undone over the courier's API, so "Move back to Booked" only changed
 *        our record while the courier still came; only Cancel shipment stops it, and Create pickup
 *        never asks again (owner, 23 Nov 2026). The server refuses both as well.
 * WHERE: shipment-cancel-dialog (Cancel… popup), shipments-bulk-actions (selection bar).
 */

export type CancelChoice = 'back' | 'shipment' | 'sendBack' | 'marked'

/**
 * The Cancel popup's choices that fit where the parcel is (owner, 18 Nov 2026): at the store,
 * "Cancel pickup" only while it is on a pickup and its courier did not schedule that pickup itself;
 * after pickup only "Cancel and bring it back" (RTO).
 */
export function cancelChoices(
  status: string,
  onPickup: boolean,
  pickupByCourier: string | null | undefined,
): CancelChoice[] {
  // Picked up: only Send back (RTO). "Already cancelled on the courier's app" would put the items
  // back in stock while the parcel is still moving (owner, 7 Dec 2026); the server refuses it too.
  if (status !== 'created') return ['sendBack']
  return onPickup && !pickupByCourier ? ['back', 'shipment', 'marked'] : ['shipment', 'marked']
}

/** Statuses the Cancel popup opens for: at the store, or picked up and on its way. */
const CANCELLABLE: ReadonlySet<string> = new Set([
  'created',
  'picked_up',
  'in_transit',
  'out_for_delivery',
])

/**
 * Whether a shipment's Cancel action is offered: always at the store; once picked up only when
 * the courier turns a cancel after pickup into a return over its API (`courierReturns`,
 * Delhivery), Return to sender (RTO) being the one choice left then. RapidShyp and Shiprocket
 * refuse a cancel once picked up, so their RTO is asked for in their own panel (12 Dec 2026).
 */
export const cancelOffered = (status: string, courierReturns: boolean): boolean =>
  CANCELLABLE.has(status) && (status === 'created' || courierReturns)

/**
 * The ticked parcels a pickup action may take (`movable`), and the courier's name when any were
 * left out because their courier schedules its own pickup (`courier`, null when none were).
 */
export function splitCourierPickups(
  ids: string[],
  courierPickups: Readonly<Record<string, string>>,
): { movable: string[]; courier: string | null } {
  const movable = ids.filter((id) => !courierPickups[id])
  const left = ids.find((id) => courierPickups[id])
  return { movable, courier: left ? (courierPickups[left] ?? null) : null }
}
