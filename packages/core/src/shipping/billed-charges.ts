/** SOURCE OF TRUTH: applyBilledCharges, syncBilledCharges, dueForBillAsk
 * WHAT:  records a courier's bill on its shipments (0287): `courier_charge_paise` and
 *        `insurance_paise` become what the courier billed (profit reads those), the values they
 *        held before go to `booked_*` once, and the charged weight, zone, mode, when and each
 *        charge or refund are kept. The sweep asks couriers with `billedCharges` (Shiprocket)
 *        3 h after booking and then daily for 30 days; the import (courier-bill/import.ts)
 *        brings the rest (Delhivery's wallet export).
 * WHY:   couriers re-weigh after pickup and charge again (Delhivery +₹507 on one parcel,
 *        ~₹766 over Nov 2026), which profit never saw: the charge saved at booking was final.
 * WHERE: worker courier-charges sweep; api shipments.importCourierBill.
 *
 * The bill replaces a charge the merchant typed: it is the courier's own figure. The typed or
 * booked figure stays in `booked_charge_paise`, so the difference shows. A cancelled shipment
 * is recorded too (profit already leaves it out).
 */
import { type Db, type StoreTx, shipment, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import type { BilledCharge, BilledChargeEntry, ShippingProvider } from '@commerce/shipping'
import { and, eq, gt, inArray, lte, ne } from 'drizzle-orm'

const HOUR_MS = 3_600_000
/** First ask this long after booking; then once a day. */
export const BILL_FIRST_ASK_MS = 3 * HOUR_MS
export const BILL_EVERY_MS = 24 * HOUR_MS
/** Couriers re-weigh at the hub and again at delivery; a month covers RTOs too. */
export const BILL_GIVE_UP_MS = 30 * 24 * HOUR_MS
/** Waybills per `billedCharges` call. */
const BATCH = 20
/** History entries kept per shipment. */
const HISTORY_MAX = 40

/** True when a shipment booked at `bookedAt` is due an ask in the run at `now` (see actual-charge.ts). */
export function dueForBillAsk(bookedAt: Date, now: Date, runEveryMs: number): boolean {
  const age = now.getTime() - bookedAt.getTime()
  if (age < BILL_FIRST_ASK_MS || age >= BILL_GIVE_UP_MS) return false
  return (age - BILL_FIRST_ASK_MS) % BILL_EVERY_MS < runEveryMs
}

const entryKey = (e: BilledChargeEntry) => e.ref || `${e.at}|${e.paise}|${e.kind}`

/** Old history plus the new entries, each once (by its ref), oldest first, capped. */
export function mergeChargeHistory(
  old: unknown,
  add: readonly BilledChargeEntry[] | undefined,
): BilledChargeEntry[] {
  const list = Array.isArray(old) ? (old as BilledChargeEntry[]) : []
  const byKey = new Map(list.map((e) => [entryKey(e), e]))
  for (const e of add ?? []) byKey.set(entryKey(e), e)
  return [...byKey.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-HISTORY_MAX)
}

export type BillApplyResult = {
  /** Bills that matched one of this store's shipments. */
  matched: number
  /** Shipments whose charge, weight or insurance changed. */
  updated: number
  /** AWBs in the bill with no shipment here (another store, a return, an account fee). */
  unmatched: string[]
}

const positive = (n: number | null | undefined) =>
  n != null && Number.isFinite(n) && n >= 0 ? Math.round(n) : null

/**
 * Records `bills` (keyed by waybill) on this store's shipments with `provider`, in the caller's
 * store transaction. Re-applying the same bill changes nothing.
 */
export async function applyBilledCharges(
  tx: StoreTx,
  provider: string,
  bills: ReadonlyMap<string, BilledCharge | null>,
  opts: { source: 'api' | 'import'; now?: Date | undefined },
): Promise<BillApplyResult> {
  const now = opts.now ?? new Date()
  const waybills = [...bills.keys()]
  const result: BillApplyResult = { matched: 0, updated: 0, unmatched: [] }
  if (waybills.length === 0) return result
  const rows: (typeof shipment.$inferSelect)[] = []
  for (let i = 0; i < waybills.length; i += 500) {
    rows.push(
      ...(await tx
        .select()
        .from(shipment)
        .where(
          and(
            eq(shipment.provider, provider),
            inArray(shipment.waybill, waybills.slice(i, i + 500)),
          ),
        )),
    )
  }
  const byWaybill = new Map(rows.map((r) => [r.waybill, r]))
  for (const [waybill, bill] of bills) {
    const row = byWaybill.get(waybill)
    if (!row) {
      result.unmatched.push(waybill)
      continue
    }
    if (!bill) continue
    result.matched += 1
    const freight = positive(bill.freightPaise)
    const insurance = positive(bill.insurancePaise)
    const grams = positive(bill.chargedWeightGrams) || null
    const firstBill = row.billedChargePaise == null && freight != null
    const next = {
      ...(freight != null
        ? {
            courierChargePaise: freight,
            billedChargePaise: freight,
            bookedChargePaise: firstBill
              ? (positive(bill.initialPaise) ?? row.courierChargePaise)
              : row.bookedChargePaise,
          }
        : {}),
      ...(insurance != null
        ? {
            insurancePaise: insurance,
            billedInsurancePaise: insurance,
            bookedInsurancePaise:
              row.billedInsurancePaise == null ? row.insurancePaise : row.bookedInsurancePaise,
          }
        : {}),
      chargedWeightGrams: grams ?? row.chargedWeightGrams,
      billedZone: bill.zone?.trim() || row.billedZone,
      billedMode: bill.mode?.trim() || row.billedMode,
    }
    const history = mergeChargeHistory(row.chargeHistory, bill.entries)
    const changed =
      (freight != null && freight !== row.billedChargePaise) ||
      (insurance != null && insurance !== row.billedInsurancePaise) ||
      next.chargedWeightGrams !== row.chargedWeightGrams ||
      next.billedZone !== row.billedZone ||
      next.billedMode !== row.billedMode ||
      history.length !== (Array.isArray(row.chargeHistory) ? row.chargeHistory.length : 0)
    if (!changed) continue
    await tx
      .update(shipment)
      .set({
        ...next,
        billedAt: bill.at ?? row.billedAt ?? now,
        billedSource: opts.source,
        chargeHistory: history,
        updatedAt: now,
      })
      .where(eq(shipment.id, row.id))
    result.updated += 1
  }
  return result
}

export type BilledChargeSyncResult = { asked: number; updated: number; failed: number }

/**
 * One store: its booked, not cancelled shipments on couriers with `billedCharges`, booked 3 h to
 * 30 days ago and due an ask (`dueForBillAsk`), asked in batches per courier outside any
 * transaction. A failed batch is logged and counted; its next day asks again.
 */
export async function syncBilledCharges(
  db: Db,
  storeId: string,
  providers: readonly ShippingProvider[],
  opts: { now?: Date | undefined; runEveryMs: number },
): Promise<BilledChargeSyncResult> {
  const now = opts.now ?? new Date()
  const result: BilledChargeSyncResult = { asked: 0, updated: 0, failed: 0 }
  const byId = new Map(providers.filter((p) => p.billedCharges).map((p) => [p.id, p]))
  if (byId.size === 0) return result
  const rows = await withStore(db, storeId, (tx) =>
    tx
      .select({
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
          ne(shipment.status, 'cancelled'),
          gt(shipment.createdAt, new Date(now.getTime() - BILL_GIVE_UP_MS)),
          lte(shipment.createdAt, new Date(now.getTime() - BILL_FIRST_ASK_MS)),
        ),
      ),
  )
  const due = rows.filter((r) => dueForBillAsk(r.createdAt, now, opts.runEveryMs))
  for (const [id, provider] of byId) {
    const mine = due.filter((r) => r.provider === id)
    for (let i = 0; i < mine.length; i += BATCH) {
      const batch = mine.slice(i, i + BATCH)
      result.asked += batch.length
      let bills: Map<string, BilledCharge | null>
      try {
        // biome-ignore lint/style/noNonNullAssertion: filtered to couriers with billedCharges
        bills = await provider.billedCharges!(
          batch.map((r) => ({ waybill: r.waybill, providerRef: r.providerRef })),
        )
      } catch (err) {
        result.failed += batch.length
        logger.warn('courier bill lookup failed', { storeId, provider: id, error: err })
        continue
      }
      const r = await withStore(db, storeId, (tx) =>
        applyBilledCharges(tx, id, bills, { source: 'api', now }),
      )
      result.updated += r.updated
    }
  }
  return result
}
