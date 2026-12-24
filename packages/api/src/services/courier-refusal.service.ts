/** SOURCE OF TRUTH: refusalNote, refusalWriter, recentRefusals, markFailedRecently
 * WHAT:  A courier's refusal kept after the booking fails: a line on the order timeline, and for
 *        "no tracking number" a 24-hour mark on that service for the PIN code.
 * WHY:   #2627 and #2628 (23 Dec 2026): RapidShyp listed Amazon Shipping Surface as serviceable,
 *        then answered "AWB allocation failed for all shipments" twice. The list cannot tell staff
 *        it will fail, so the booking screen remembers that it did.
 * WHERE: `bookShipment` (Create shipment) and the Shipments bulk booking write; the Create
 *        shipment quotes read.
 */
import type { CourierRateRow, ShippingRegistry } from '@commerce/core'
import { address, courierRefusal, order, orderNote, type StoreTx } from '@commerce/db'
import { CourierError, describeCourierFailureForStaff } from '@commerce/shipping'
import { and, desc, eq, gt, inArray } from 'drizzle-orm'

/** The answer that means "this courier gave no tracking number": RapidShyp's words. */
const NO_TRACKING_NUMBER = /awb\s*allocation\s*failed/i

/** How long a refused service stays marked for its PIN code. */
export const FAILED_RECENTLY_HOURS = 24

/**
 * A courier's refusal for the order timeline: our words, then the courier's own answer and its
 * HTTP status, so a failed booking can be looked into later. Null for anything that is not a
 * courier's answer.
 */
export function refusalNote(registry: ShippingRegistry, err: unknown): string | null {
  if (!(err instanceof CourierError)) return null
  const label = registry.get(err.provider)?.label ?? err.provider
  const said = describeCourierFailureForStaff(err)
  const reason = err.reason?.trim()
  const answer = reason && !said.includes(reason) ? ` ${label} answered: ${reason}` : ''
  const status = err.status ? ` (HTTP ${err.status})` : ''
  return `Booking with ${label} failed: ${said}${answer}${status}`.slice(0, 2000)
}

type Tried = { serviceId?: string | undefined; serviceLabel?: string | undefined }

/**
 * What to write for a courier's refusal, run in a transaction the caller picks (the bulk
 * booking's own; a fresh one after Create shipment's rolled back). Null when there is nothing.
 */
export function refusalWriter(
  registry: ShippingRegistry,
  storeId: string,
  orderId: string,
  err: unknown,
  tried: Tried,
): ((tx: StoreTx) => Promise<void>) | null {
  const note = refusalNote(registry, err)
  if (!note || !(err instanceof CourierError)) return null
  const reason = err.reason?.trim() ?? ''
  const noTrackingNumber = NO_TRACKING_NUMBER.test(reason) || NO_TRACKING_NUMBER.test(err.message)
  return async (tx) => {
    await tx.insert(orderNote).values({ storeId, orderId, body: note })
    if (!noTrackingNumber) return
    const [to] = await tx
      .select({ pincode: address.pincode })
      .from(order)
      .innerJoin(address, eq(address.id, order.shippingAddressId))
      .where(eq(order.id, orderId))
    if (!to?.pincode) return
    await tx.insert(courierRefusal).values({
      storeId,
      providerId: err.provider,
      serviceId: tried.serviceId ?? '',
      serviceLabel: tried.serviceLabel ?? '',
      pincode: to.pincode,
      reason: reason || 'No tracking number',
    })
  }
}

export type RefusalMark = {
  providerId: string
  serviceId: string
  serviceLabel: string
  pincode: string
  reason: string
  at: Date
}

/** The marks for these PIN codes from the last 24 hours, newest first. */
export async function recentRefusals(
  tx: StoreTx,
  storeId: string,
  pincodes: readonly string[],
  now: Date,
): Promise<RefusalMark[]> {
  const wanted = [...new Set(pincodes.filter(Boolean))]
  if (wanted.length === 0) return []
  const since = new Date(now.getTime() - FAILED_RECENTLY_HOURS * 3_600_000)
  const rows = await tx
    .select({
      providerId: courierRefusal.providerId,
      serviceId: courierRefusal.serviceId,
      serviceLabel: courierRefusal.serviceLabel,
      pincode: courierRefusal.pincode,
      reason: courierRefusal.reason,
      at: courierRefusal.createdAt,
    })
    .from(courierRefusal)
    .where(
      and(
        eq(courierRefusal.storeId, storeId),
        inArray(courierRefusal.pincode, wanted),
        gt(courierRefusal.createdAt, since),
      ),
    )
    .orderBy(desc(courierRefusal.createdAt))
  return rows
}

/** Same service: by id when the mark has one, else by its name. */
const sameService = (row: CourierRateRow, mark: RefusalMark) =>
  row.providerId === mark.providerId &&
  (mark.serviceId
    ? row.serviceId === mark.serviceId
    : !!mark.serviceLabel && (row.serviceLabel ?? row.providerLabel) === mark.serviceLabel)

/**
 * The rows for one PIN code with each refused service marked `failedRecently` and moved last
 * (keeping the others' order). A marked row loses its badges: it is never "Recommended".
 */
export function markFailedRecently(
  rows: CourierRateRow[],
  marks: readonly RefusalMark[],
  pincode: string,
): CourierRateRow[] {
  const here = marks.filter((m) => m.pincode === pincode)
  if (here.length === 0) return rows
  const marked = rows.map((row) => {
    const mark = here.find((m) => sameService(row, m))
    return mark
      ? { ...row, badges: [], failedRecently: { at: mark.at.toISOString(), reason: mark.reason } }
      : row
  })
  return [...marked.filter((r) => !r.failedRecently), ...marked.filter((r) => r.failedRecently)]
}
