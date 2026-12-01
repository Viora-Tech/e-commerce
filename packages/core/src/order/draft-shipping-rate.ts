/** SOURCE OF TRUTH: the shipping rate a draft order was sold on — WHAT: the rate staff picked in "Add shipping" (with its courier service) and the order's shipping snapshot from it / WHY: a converted draft abroad books the ShipGlobal service it was priced on, as a checkout order does (`withCourierPick`) */
import type { OrderShippingSnapshot } from '@commerce/db'
import { z } from 'zod'
import { rateRowId } from '../shipping/local-options'
import { primaryRateId } from '../shipping/profiles'

/** The courier service a "Calculated by courier" rate was priced on (`OrderCourierPick`). */
const CourierPickSchema = z.object({
  appId: z.string().trim().min(1).max(60),
  serviceId: z.string().max(120),
  serviceLabel: z.string().trim().max(120),
  carrier: z.string().trim().max(120).nullable(),
  courierCostPaise: z.number().int().min(0),
  handlingFeePaise: z.number().int().min(0),
})

/** The rate staff picked in "Add shipping"; its price is the draft's `shippingPaise`. */
export const DraftShippingRateSchema = z.object({
  rateId: z.string().trim().min(1).max(400),
  name: z.string().trim().min(1).max(160),
  zoneId: z.string().max(80).default(''),
  zoneName: z.string().max(160).default(''),
  minTransitDays: z.number().int().min(0).max(365).nullable().default(null),
  maxTransitDays: z.number().int().min(0).max(365).nullable().default(null),
  courier: CourierPickSchema.nullish(),
})

export type DraftShippingRate = z.infer<typeof DraftShippingRateSchema>

/**
 * The order's shipping columns from the rate staff picked: its snapshot (with the courier
 * service, so Create shipment books it with that app, `withCourierPick`) at the draft's
 * charge. Null clears them (a typed charge); undefined keeps what the draft has. A pick of the
 * rate the draft already carries keeps the rest of its snapshot (a checkout draft's route).
 */
export function draftShippingColumns(
  rate: DraftShippingRate | null | undefined,
  shippingPaise: number,
  existing: OrderShippingSnapshot | null = null,
) {
  if (rate === undefined) return {}
  if (rate === null) return { shippingRateId: null, shippingRateName: null, shipping: null }
  const kept = existing?.rateId === rate.rateId ? existing : null
  const shipping: OrderShippingSnapshot = {
    ...(kept ?? {}),
    rateId: rate.rateId,
    rateName: rate.name,
    zoneId: rate.zoneId,
    zoneName: rate.zoneName,
    listPricePaise: kept?.listPricePaise ?? shippingPaise,
    pricePaise: shippingPaise,
    codSurchargePaise: null,
    minTransitDays: rate.minTransitDays,
    maxTransitDays: rate.maxTransitDays,
    ...(rate.courier ? { courier: rate.courier } : {}),
  }
  const rowId = rateRowId(rate.rateId, primaryRateId)
  return {
    // The rate row's id, only when it reads as one (a uuid); the snapshot keeps the full id.
    shippingRateId: rowId && UUID.test(rowId) ? rowId : null,
    shippingRateName: rate.name,
    shipping,
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
