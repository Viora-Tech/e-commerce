/** SOURCE OF TRUTH: the courier charge read back after booking (`syncActualCharges`)
 * WHAT:  fills `shipment.courier_charge_paise` from the courier's own bill for couriers whose
 *        quote is not their bill (`quoteIsCharge: false`) and that can say what they billed
 *        (`ShippingProvider.actualCharge`, Shiprocket today). Asks a few hours after booking,
 *        then once a day, for a week, then stops.
 * WHY:   such a booking saves no charge (booking-truth.ts), so the order's Profit card showed an
 *        estimate until the merchant typed the wallet figure (#2088, 2 Dec 2026).
 * WHERE: the worker's courier charge sweep (apps/worker/src/courier-charges.ts).
 *
 * A charge the merchant typed (Profit > Courier charge, `setCourierCharge`) is never replaced:
 * only a still-empty charge is filled, checked again in the update itself.
 */
import { type Db, shipment, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import type { ShippingProvider } from '@commerce/shipping'
import { and, eq, gt, inArray, isNull, lte, ne } from 'drizzle-orm'

const HOUR_MS = 3_600_000

/** First ask this long after booking (the courier prices the AWB some time after). */
export const ACTUAL_CHARGE_FIRST_ASK_MS = 3 * HOUR_MS
/** Then once a day. */
export const ACTUAL_CHARGE_EVERY_MS = 24 * HOUR_MS
/** Stop asking this long after booking: the charge stays empty for the merchant to type. */
export const ACTUAL_CHARGE_GIVE_UP_MS = 7 * 24 * HOUR_MS

/**
 * True when a shipment booked at `bookedAt` is due an ask in the sweep run at `now`, for a sweep
 * that runs every `runEveryMs`: the run that lands in the first `runEveryMs` after 3 h, 27 h,
 * 51 h ... up to 7 days. No state is kept: a run the worker missed skips that day's ask.
 */
export function dueForChargeAsk(bookedAt: Date, now: Date, runEveryMs: number): boolean {
  const since = now.getTime() - bookedAt.getTime() - ACTUAL_CHARGE_FIRST_ASK_MS
  if (since < 0 || now.getTime() - bookedAt.getTime() >= ACTUAL_CHARGE_GIVE_UP_MS) return false
  return since % ACTUAL_CHARGE_EVERY_MS < runEveryMs
}

export type ActualChargeSyncResult = { asked: number; recorded: number; failed: number }

/**
 * One store: its booked, not cancelled shipments on a courier with `actualCharge` whose charge
 * is still empty and that are due an ask (`dueForChargeAsk`). Each courier is asked outside any
 * transaction; a failed ask is logged and counted, the next due run asks again.
 */
export async function syncActualCharges(
  db: Db,
  storeId: string,
  providers: readonly ShippingProvider[],
  opts: { now?: Date | undefined; runEveryMs: number },
): Promise<ActualChargeSyncResult> {
  const now = opts.now ?? new Date()
  const result: ActualChargeSyncResult = { asked: 0, recorded: 0, failed: 0 }
  // A courier that reads its whole bill (`billedCharges`) is asked by the billed charge sweep.
  const byId = new Map(
    providers.filter((p) => p.actualCharge && !p.billedCharges).map((p) => [p.id, p]),
  )
  if (byId.size === 0) return result

  const rows = await withStore(db, storeId, (tx) =>
    tx
      .select({
        id: shipment.id,
        provider: shipment.provider,
        waybill: shipment.waybill,
        providerRef: shipment.providerRef,
        createdAt: shipment.createdAt,
      })
      .from(shipment)
      .where(
        and(
          eq(shipment.storeId, storeId),
          inArray(shipment.provider, [...byId.keys()]),
          isNull(shipment.courierChargePaise),
          ne(shipment.status, 'cancelled'),
          gt(shipment.createdAt, new Date(now.getTime() - ACTUAL_CHARGE_GIVE_UP_MS)),
          lte(shipment.createdAt, new Date(now.getTime() - ACTUAL_CHARGE_FIRST_ASK_MS)),
        ),
      ),
  )

  for (const row of rows) {
    const provider = byId.get(row.provider)
    if (!provider?.actualCharge || !dueForChargeAsk(row.createdAt, now, opts.runEveryMs)) continue
    result.asked += 1
    let paise: number | null
    try {
      paise = await provider.actualCharge({ waybill: row.waybill, providerRef: row.providerRef })
    } catch (err) {
      result.failed += 1
      logger.warn('courier charge lookup failed', {
        storeId,
        provider: row.provider,
        shipmentId: row.id,
        error: err,
      })
      continue
    }
    if (paise == null || !Number.isFinite(paise) || paise <= 0) continue
    const [saved] = await withStore(db, storeId, (tx) =>
      tx
        .update(shipment)
        .set({ courierChargePaise: Math.round(paise), updatedAt: now })
        // Still empty: a charge the merchant typed meanwhile wins.
        .where(and(eq(shipment.id, row.id), isNull(shipment.courierChargePaise)))
        .returning({ id: shipment.id }),
    )
    if (saved) result.recorded += 1
  }
  return result
}
