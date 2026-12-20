/** SOURCE OF TRUTH: recomputeCommissionForEdit — WHAT: the commission after staff edit an order's items, shipping or discount / WHY: a pending commission follows the edited order; earned money is never rewritten, only clawed back */
import { order, type StoreTx } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { type CommissionRules, computeCommission, scaleForRefund, tierFor } from './commission'
import { type CommissionRow, commissionForOrder } from './commissions'
import { goodsPaidPaise, lostForCommission } from './losses'
import { approvedSales, commissionLines, keptOrderTerms, type OrderTerms } from './order-terms'
import { getProgram, programOf } from './programs'
import { affiliate, affiliateCommission } from './schema'

/** The rates the commission was made with: the kept ones (COD), else its program's as it is now. */
async function termsFor(
  tx: StoreTx,
  storeId: string,
  current: CommissionRow,
): Promise<
  | (Pick<OrderTerms, 'tier' | 'rateOverride'> & {
      rules: CommissionRules
      collections?: OrderTerms['collections'] | undefined
    })
  | null
> {
  const kept = (await keptOrderTerms(tx, current.orderId))?.terms
  if (kept) {
    const { tier, rateOverride, collections } = kept
    return { rules: kept, tier, rateOverride, collections }
  }
  const [a] = await tx.select().from(affiliate).where(eq(affiliate.id, current.affiliateId))
  if (!a) return null
  const program =
    (current.programId ? await getProgram(tx, current.programId) : null) ??
    (await programOf(tx, storeId, a))
  return {
    rules: program.rules,
    tier: tierFor(program.rules.tiers, await approvedSales(tx, a.id)),
    rateOverride: a.rateOverride ?? null,
  }
}

/**
 * `order.edited`: work the commission out again from the edited lines and totals, with the
 * program it was credited under (cash on delivery: its rates when the order was placed), then take off what was refunded or came back since (not the
 * edit's own refunds, `lostForCommission`).
 * - Pending and in no payout: rewritten in place, up or down (base, earned, commission).
 * - Approved, paid or in a payout: only ever lowered. Not in a payout yet, the TDS follows the
 *   smaller credit; in a payout, the difference becomes a clawback the next payout recovers.
 * A reversed commission, a cancelled order, or an order with no commission is left alone.
 */
export async function recomputeCommissionForEdit(
  tx: StoreTx,
  storeId: string,
  orderId: string,
): Promise<CommissionRow | null> {
  const current = await commissionForOrder(tx, orderId)
  if (!current || current.status === 'reversed') return null
  const [o] = await tx.select().from(order).where(eq(order.id, orderId))
  if (!o || o.status === 'cancelled') return null
  const terms = await termsFor(tx, storeId, current)
  if (!terms) return null
  const result = computeCommission(
    {
      subtotalPaise: o.subtotalPaise,
      discountPaise: o.discountPaise + Math.max(0, -o.paymentAdjustmentPaise),
      lines: await commissionLines(tx, orderId, terms.collections),
    },
    terms.rules,
    terms.tier,
    terms.rateOverride,
  )
  const next = scaleForRefund(
    result.commissionPaise,
    goodsPaidPaise(o),
    await lostForCommission(tx, o),
  )
  const now = new Date()
  if (current.status === 'pending' && !current.payoutId) {
    const [row] = await tx
      .update(affiliateCommission)
      .set({
        basePaise: result.basePaise,
        earnedPaise: result.commissionPaise,
        commissionPaise: next,
        updatedAt: now,
      })
      .where(eq(affiliateCommission.id, current.id))
      .returning()
    return row ?? null
  }
  if (next >= current.commissionPaise) return current
  const lower = current.commissionPaise - next
  const [row] = await tx
    .update(affiliateCommission)
    .set({
      commissionPaise: next,
      ...(current.payoutId
        ? { clawbackPaise: current.clawbackPaise + lower }
        : {
            tdsPaise:
              current.commissionPaise > 0
                ? Math.round((current.tdsPaise * next) / current.commissionPaise)
                : current.tdsPaise,
          }),
      updatedAt: now,
    })
    .where(eq(affiliateCommission.id, current.id))
    .returning()
  return row ?? null
}
