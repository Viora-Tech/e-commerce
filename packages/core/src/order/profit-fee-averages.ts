/** SOURCE OF TRUTH: realFeeAverages, feeAverageKey, groupFeeAverages
 * WHAT:  What each gateway really charged in the last 30 days, by how the customer paid: the
 *        fees the gateways reported on payments (`payment.fee_paise`), before GST, against the
 *        amounts taken. One grouped query per store.
 * WHY:   Settings › Costs for profit shows "Real avg last 30 days: 1.63%" beside each typed
 *        rate, so the merchant sees when a rate is off.
 * WHERE: `profitCostsView` (./profit-service), admin settings/costs/gateway-fee-card.tsx.
 */

import { payment, type StoreTx } from '@commerce/db'
import { and, eq, gt, gte, inArray, isNotNull, sql } from 'drizzle-orm'
import {
  ALL_METHODS_RATE_ID,
  FEE_GST_BPS,
  FEE_TABLE_GATEWAYS,
  feeTableOf,
  type GatewayRateId,
  methodRateIdOf,
  parseMethodDetail,
} from './profit'

/** How far back the real averages look. */
export const REAL_FEE_DAYS = 30

/** The gateway card's last row: payments whose way of paying its table does not price. */
export const OTHER_RATE_ID = 'other'

/**
 * One row of a gateway card's real fees. `gateway` is the card's table id for a method row
 * (Razorpay UPI QR shares Razorpay's), and the payment's own gateway id for the `other` row,
 * as the flat rate is kept per gateway id.
 */
export type RealFeeAverage = {
  gateway: string
  rateId: GatewayRateId | typeof OTHER_RATE_ID
  payments: number
  amountPaise: number
  /** What the gateway kept, GST taken out. */
  feeBeforeGstPaise: number
}

/** The card row a payment's fee belongs to, as `gatewayMethodRate` prices it. */
export function feeAverageKey(
  provider: string,
  methodRaw: unknown,
): Pick<RealFeeAverage, 'gateway' | 'rateId'> {
  const tableId = feeTableOf(provider)
  const rows = tableId ? FEE_TABLE_GATEWAYS[tableId] : undefined
  if (tableId && rows) {
    if (rows.includes(ALL_METHODS_RATE_ID)) return { gateway: tableId, rateId: ALL_METHODS_RATE_ID }
    const methodId = methodRateIdOf(parseMethodDetail(methodRaw))
    if (methodId && rows.includes(methodId)) return { gateway: tableId, rateId: methodId }
  }
  return { gateway: provider, rateId: OTHER_RATE_ID }
}

type GroupedRow = {
  provider: string
  method: unknown
  payments: number
  amountPaise: number
  feeBeforeGstPaise: number
}

/** Sums the grouped rows into one per card row, in a stable order. */
export function groupFeeAverages(rows: readonly GroupedRow[]): RealFeeAverage[] {
  const out = new Map<string, RealFeeAverage>()
  for (const r of rows) {
    const key = feeAverageKey(r.provider, r.method)
    const id = `${key.gateway}:${key.rateId}`
    const prev = out.get(id) ?? { ...key, payments: 0, amountPaise: 0, feeBeforeGstPaise: 0 }
    out.set(id, {
      ...prev,
      payments: prev.payments + r.payments,
      amountPaise: prev.amountPaise + r.amountPaise,
      feeBeforeGstPaise: prev.feeBeforeGstPaise + r.feeBeforeGstPaise,
    })
  }
  return [...out.values()]
    .filter((r) => r.amountPaise > 0)
    .sort((a, b) => `${a.gateway}:${a.rateId}`.localeCompare(`${b.gateway}:${b.rateId}`))
}

/**
 * Real fees of the store's payments in the last 30 days that carry the gateway's own fee.
 * A fee saved without its GST split has 18% GST taken out, as gateways charge it.
 */
export async function realFeeAverages(
  tx: StoreTx,
  storeId: string,
  now: Date = new Date(),
): Promise<RealFeeAverage[]> {
  const since = new Date(now.getTime() - REAL_FEE_DAYS * 24 * 60 * 60 * 1000)
  const gstShare = `${FEE_GST_BPS}.0 / ${10_000 + FEE_GST_BPS}`
  const rows = await tx
    .select({
      provider: payment.provider,
      method: payment.methodDetail,
      payments: sql<number>`count(*)::int`,
      // A payment in another currency: the gateway's own converted amount, the one it priced.
      amountPaise: sql<string>`sum(coalesce(${payment.settledBasePaise}, ${payment.amountPaise}))::bigint`,
      feeBeforeGstPaise: sql<string>`sum(greatest(0, ${payment.feePaise} - coalesce(${payment.feeTaxPaise}, round(${payment.feePaise} * ${sql.raw(gstShare)}))))::bigint`,
    })
    .from(payment)
    .where(
      and(
        eq(payment.storeId, storeId),
        isNotNull(payment.feePaise),
        inArray(payment.status, ['captured', 'refunded']),
        gt(payment.amountPaise, 0),
        gte(payment.createdAt, since),
      ),
    )
    .groupBy(payment.provider, payment.methodDetail)
  return groupFeeAverages(
    rows.map((r) => ({
      provider: r.provider,
      method: r.method,
      payments: Number(r.payments),
      amountPaise: Number(r.amountPaise),
      feeBeforeGstPaise: Number(r.feeBeforeGstPaise),
    })),
  )
}
