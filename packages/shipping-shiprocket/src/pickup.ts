/**
 * Shiprocket's pickup request: `POST /courier/generate/pickup` with `{ shipment_id: [...] }`,
 * answered `{ pickup_status: 1, response: { pickup_scheduled_date, pickup_token_number } }` when
 * taken (the shape the published SDKs read: ShipKore libshipkore, mritunjay10/shiprocket-api).
 * Asked right after the AWB at booking, so the parcel goes to To be picked up (owner, 23 Nov 2026);
 * when Shiprocket refuses there, the parcel stays in Booked and Create pickup asks again here.
 */

import {
  CourierError,
  type SchedulePickupInput,
  type SchedulePickupResult,
} from '@commerce/shipping'

const GENERATE_PICKUP = '/courier/generate/pickup'

type GeneratePickupResponse = {
  pickup_status?: number | string
  message?: string
  response?: { pickup_scheduled_date?: string; pickup_token_number?: string; data?: string }
}

type Post = <T>(path: string, body: unknown) => Promise<T>

/** Shiprocket's words for a parcel that already has a pickup ("Already in Pickup Queue"). */
const alreadyOnPickup = (said: string | undefined) =>
  !!said && /already\b.*\b(pickup|queue|scheduled|generated)|pickup.*already/i.test(said)

/** Shiprocket took the pickup request. */
const pickupTaken = (r: GeneratePickupResponse | undefined) => Number(r?.pickup_status) === 1

/** At booking: true when Shiprocket took the pickup; any refusal or error leaves it to Create pickup. */
export async function pickupAtBooking(
  post: Post,
  shipmentId: number | string | undefined,
): Promise<boolean> {
  if (shipmentId === undefined) return false
  const r = await post<GeneratePickupResponse>(GENERATE_PICKUP, {
    shipment_id: [Number(shipmentId)],
  }).catch(() => undefined)
  return pickupTaken(r)
}

/**
 * Create pickup for booked parcels: their Shiprocket shipment ids are the `providerRef` booking
 * saved. Refused, it throws in the merchant's words and core records the pickup as failed, so the
 * parcels stay in Booked.
 */
export async function scheduleShiprocketPickup(
  post: Post,
  provider: string,
  input: Pick<SchedulePickupInput, 'parcels'>,
): Promise<SchedulePickupResult> {
  const parcels = input.parcels ?? []
  const missing = parcels.filter((p) => !Number.isFinite(Number(p.providerRef)) || !p.providerRef)
  if (parcels.length === 0 || missing.length > 0) {
    throw new CourierError(
      'rejected',
      provider,
      missing.length > 0
        ? `Shiprocket's shipment number is missing for AWB ${missing.map((p) => p.waybill).join(', ')}. Ask for the pickup on Shiprocket's panel.`
        : 'Pick the parcels to be picked up.',
    )
  }
  const ids = parcels.map((p) => Number(p.providerRef))
  const fallbackId = parcels.map((p) => p.waybill).join(', ')
  let r: GeneratePickupResponse
  try {
    r = await post<GeneratePickupResponse>(GENERATE_PICKUP, { shipment_id: ids })
  } catch (error) {
    // Asked again for a parcel Shiprocket already has on a pickup (the ask at booking went
    // through): that is done, not a failure.
    if (error instanceof CourierError && alreadyOnPickup(error.reason)) {
      return { providerPickupId: fallbackId }
    }
    throw error
  }
  if (!pickupTaken(r)) {
    const said = (r?.message || r?.response?.data || '').trim()
    if (alreadyOnPickup(said)) return { providerPickupId: fallbackId }
    throw new CourierError(
      'rejected',
      provider,
      `Shiprocket did not take the pickup${said ? `: ${said}` : '.'}`,
      { reason: said || undefined },
    )
  }
  return {
    providerPickupId: r.response?.pickup_token_number?.toString().trim() || fallbackId,
  }
}
