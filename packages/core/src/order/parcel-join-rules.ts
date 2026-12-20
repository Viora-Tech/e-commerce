/** SOURCE OF TRUTH: joinBlock, joinableParcels, joinedMoney
 * WHAT:  Which of an order's parcels may ship as one ("Ship together"), why not when they may
 *        not, and the money share the joined parcel keeps. Pure.
 * WHY:   The order page's button and the action itself must give the same answer, so staff are
 *        never offered a join the server refuses.
 * WHERE: parcel-join.ts.
 */
import type { fulfillmentOrder } from '@commerce/db'
import type { OrderGst } from '../tax/gst'
import { mergeOrderGst } from '../tax/parcel-gst'

type ParcelRow = typeof fulfillmentOrder.$inferSelect

export type JoinParcel = Pick<
  ParcelRow,
  'id' | 'position' | 'status' | 'locationId' | 'gstRegistrationId' | 'needsTransfer'
> & {
  /** Put on hold by staff or an automation (`held_at`). */
  held: boolean
  /** A label that is not cancelled carries it. */
  shipped: boolean
  /** A GST invoice was already issued for it. */
  invoiced: boolean
  /** The courier service checkout saved for it (`savedRouteKey`). */
  routeKey: string | null
  lines: { variantId: string; quantity: number; fulfilledQuantity: number }[]
}

export type JoinBlock =
  | 'too_few'
  | 'gone'
  | 'shipped'
  | 'held'
  | 'needs_transfer'
  | 'invoiced'
  | 'different_place'
  | 'different_courier'
  | 'not_arrived'

/** Units on the shelf of a location, by variant. */
export type Shelf = (variantId: string, locationId: string) => number

function parcelBlock(p: JoinParcel): JoinBlock | null {
  if (p.status === 'cancelled' || p.lines.length === 0) return 'gone'
  if (p.status === 'fulfilled' || p.shipped || p.lines.some((l) => l.fulfilledQuantity > 0)) {
    return 'shipped'
  }
  if (p.held) return 'held'
  if (p.needsTransfer) return 'needs_transfer'
  return p.invoiced ? 'invoiced' : null
}

/** Every unit of these parcels is on the shelf, lines of one variant counted together. */
function arrived(parcels: readonly JoinParcel[], shelf: Shelf): boolean {
  const wanted = new Map<string, number>()
  for (const l of parcels.flatMap((p) => p.lines)) {
    wanted.set(l.variantId, (wanted.get(l.variantId) ?? 0) + l.quantity)
  }
  const at = parcels[0]?.locationId ?? ''
  return [...wanted].every(([variantId, quantity]) => shelf(variantId, at) >= quantity)
}

const samePlace = (a: JoinParcel, b: JoinParcel) =>
  a.locationId === b.locationId && a.gstRegistrationId === b.gstRegistrationId

/** Why these parcels cannot go as one, or null when they can. */
export function joinBlock(parcels: readonly JoinParcel[], shelf: Shelf): JoinBlock | null {
  const [first] = parcels
  if (!first || parcels.length < 2) return 'too_few'
  for (const p of parcels) {
    const block = parcelBlock(p)
    if (block) return block
  }
  if (!parcels.every((p) => samePlace(first, p))) return 'different_place'
  if (!parcels.every((p) => p.routeKey === first.routeKey)) return 'different_courier'
  return arrived(parcels, shelf) ? null : 'not_arrived'
}

/**
 * The parcels to offer together: the first two or more from one place, with one courier saved at
 * checkout, that can go now, in parcel order; one whose items have not all arrived is left for later. Empty when none.
 */
export function joinableParcels(parcels: readonly JoinParcel[], shelf: Shelf): string[] {
  const free = parcels
    .filter((p) => parcelBlock(p) === null)
    .toSorted((a, b) => a.position - b.position)
  for (const first of free) {
    const picked: JoinParcel[] = []
    for (const p of free.filter((x) => samePlace(first, x) && x.routeKey === first.routeKey)) {
      if (arrived([...picked, p], shelf)) picked.push(p)
    }
    if (picked.length > 1) return picked.map((p) => p.id)
  }
  return []
}

type Shares = Pick<
  ParcelRow,
  | 'subtotalPaise'
  | 'discountPaise'
  | 'adjustmentPaise'
  | 'shippingPaise'
  | 'totalPaise'
  | 'taxPaise'
  | 'taxBreakdown'
>

export const NO_SHARES: Shares = {
  subtotalPaise: null,
  discountPaise: null,
  adjustmentPaise: null,
  shippingPaise: null,
  totalPaise: null,
  taxPaise: null,
  taxBreakdown: null,
}

const isGst = (v: unknown): v is OrderGst =>
  typeof v === 'object' && v !== null && Array.isArray((v as OrderGst).byRate)

/**
 * The joined parcel's share of the order's money. The whole order in one parcel needs none: the
 * order's own totals apply, as after a split. With another parcel beside it the shares add up, so
 * cash on delivery and the invoice keep their part of the discount and shipping; none when a
 * parcel had no share to add.
 */
export function joinedMoney(parcels: readonly Shares[], wholeOrder: boolean): Shares {
  const taxes = parcels.map((p) => p.taxBreakdown).filter(isGst)
  if (wholeOrder || taxes.length < parcels.length || parcels.some((p) => p.totalPaise === null)) {
    return NO_SHARES
  }
  const sum = (key: Exclude<keyof Shares, 'taxBreakdown'>) =>
    parcels.reduce((n, p) => n + (p[key] ?? 0), 0)
  return {
    subtotalPaise: sum('subtotalPaise'),
    discountPaise: sum('discountPaise'),
    adjustmentPaise: sum('adjustmentPaise'),
    shippingPaise: sum('shippingPaise'),
    totalPaise: sum('totalPaise'),
    taxPaise: sum('taxPaise'),
    taxBreakdown: mergeOrderGst(taxes),
  }
}
