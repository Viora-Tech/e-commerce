/** SOURCE OF TRUTH: savedRouteKey, joinParcelRoutes — WHAT: the courier route checkout saved for a
 * parcel, and the order's saved routes rewritten once parcels with the same one were joined
 * ("Ship together") / WHY: booking, margin, profit and the order page read one entry per parcel.
 * Parcels with different routes are never joined (parcel-join-rules.ts), so a glass mousepad on
 * insured Surface cannot end up on the mouse's Air. Pure.
 */
import type { OrderDeliveryParcelRoute, OrderDeliveryRoute } from '@commerce/db'
import { type ParcelRef, parcelRouteOf } from './booking'

/** The courier service saved for a parcel; null when the order saved none of its own for it. */
export function savedRouteKey(
  delivery: OrderDeliveryRoute | null | undefined,
  parcel: ParcelRef,
): string | null {
  return parcelRouteOf(delivery, parcel)?.route?.key ?? null
}

/** The sum, or null when one of them is not known. */
const total = (amounts: ReadonlyArray<number | null>): number | null =>
  amounts.some((a) => a === null) ? null : amounts.reduce<number>((n, a) => n + (a ?? 0), 0)

/** A late quote's parcels now read by the joined one (their costs add up, `lateQuoteOf`). */
function withLateQuote(
  delivery: OrderDeliveryRoute,
  ids: ReadonlySet<string>,
  keptId: string,
): OrderDeliveryRoute {
  const late = delivery.lateQuote
  if (!late?.parcels) return delivery
  const parcels = late.parcels.map((p) =>
    p.fulfillmentOrderId && ids.has(p.fulfillmentOrderId)
      ? { ...p, fulfillmentOrderId: keptId }
      : p,
  )
  return { ...delivery, lateQuote: { ...late, parcels } }
}

/**
 * The saved routes after `joined` (all with the same route) became the parcel `keptId`. Unchanged
 * when the order saved nothing per parcel (one courier for the whole order, zone rates). Until the
 * label is booked the joined parcel's courier cost is what checkout quoted for its parts.
 */
export function joinParcelRoutes(
  delivery: OrderDeliveryRoute,
  input: {
    keptId: string
    joined: readonly ParcelRef[]
    /** The order's other live parcels: the entries they read stay. */
    others: readonly ParcelRef[]
  },
): OrderDeliveryRoute {
  const { keptId } = input
  const ids = new Set(input.joined.flatMap((p) => (p.id ? [p.id] : [])))
  const base = withLateQuote(delivery, ids, keptId)
  const readBy = (refs: readonly ParcelRef[]) =>
    new Set(refs.flatMap((p) => parcelRouteOf(delivery, p) ?? []))
  const own = [...readBy(input.joined)]
  const [first] = own
  if (!first) return base
  const elsewhere = readBy(input.others)
  const replaced = own.filter((r) => !elsewhere.has(r))
  const insured = own.some((r) => r.insured)
  // The later promise: the goods that came last decide when it arrives.
  const promise = own.toSorted((a, b) =>
    (b.promisedLatest ?? '').localeCompare(a.promisedLatest ?? ''),
  )[0]
  const merged: OrderDeliveryParcelRoute = {
    locationId: first.locationId,
    onHold: false,
    fulfillmentOrderId: keptId,
    variantIds: [...new Set(input.joined.flatMap((p) => p.variantIds ?? []))],
    route: first.route,
    insured,
    insurancePaise: insured
      ? total(replaced.filter((r) => r.insured).map((r) => r.insurancePaise))
      : null,
    markupPaise: replaced.reduce((n, r) => n + r.markupPaise, 0),
    courierCostPaise: total(replaced.map((r) => r.courierCostPaise)),
    promisedEarliest: promise?.promisedEarliest ?? null,
    promisedLatest: promise?.promisedLatest ?? null,
  }
  const before = delivery.parcels ?? []
  const at = before.findIndex((r) => replaced.includes(r))
  const rest = before.filter((r) => !replaced.includes(r))
  return { ...base, parcels: rest.toSpliced(at < 0 ? rest.length : at, 0, merged) }
}
