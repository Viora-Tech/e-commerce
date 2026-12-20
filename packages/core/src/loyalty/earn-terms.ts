/** SOURCE OF TRUTH: the earning rule an order earned under — WHAT: today's rule as terms to save on an order's entry (`loyalty_entry.earn_terms`), an order's points under saved terms, and the terms of an entry made before they were saved, worked out from its saved points and the order's money at that time / WHY: changing the rate or turning order points off must not move points a shopper already earned, nor make a later refund take the wrong share */
import type { LoyaltyEarnTerms, loyaltyEntry } from '@commerce/db'
import type { StoreContext } from '../context'
import { orderPointsBase } from './order-base'
import { orderEarnConfig } from './rules'
import { boostedPoints, type LoyaltySettings, pointsForPaise } from './settings'

type EntryRow = typeof loyaltyEntry.$inferSelect
type Boost = Pick<EntryRow, 'multiplierBp' | 'bonusPoints'>

/** The most points per ₹100 a rule can give (`EarnRuleInputSchema` and the settings agree). */
const MAX_RATE = 100

/** The store's order earning rule now, as terms, and the rule row it came from. */
export async function earnTermsNow(
  ctx: StoreContext,
  settings: LoyaltySettings,
): Promise<{ terms: LoyaltyEarnTerms; ruleId: string | null }> {
  const cfg = await orderEarnConfig(ctx, settings)
  return {
    ruleId: cfg.ruleId,
    terms: {
      pointsPer100: cfg.pointsPer100,
      includeShipping: settings.includeShipping,
      includeTaxes: settings.includeTaxes,
      excludeTags: cfg.excludeTags,
    },
  }
}

const boosted = (basePaise: number, rate: number, e: Boost) =>
  boostedPoints(pointsForPaise(basePaise, rate), e.multiplierBp ?? 10_000, e.bonusPoints ?? 0)

/** An order entry's points from the order as it is now, under `terms` and the entry's fixed boost; 0 when the order no longer earns. */
export async function orderPointsUnder(
  ctx: StoreContext,
  e: Pick<EntryRow, 'orderId'> & Boost,
  terms: LoyaltyEarnTerms,
) {
  if (!e.orderId) return { points: 0, base: null }
  const base = await orderPointsBase(ctx, e.orderId, terms)
  return { points: base?.earns ? boosted(base.basePaise, terms.pointsPer100, e) : 0, base }
}

/**
 * The rate that gives `points` on `basePaise` with the entry's boost: today's when it fits, else
 * the closest whole one, else (`exact` off) the fraction that just reaches them. Null when
 * nothing does. Pure.
 */
export function rateFor(
  points: number,
  basePaise: number,
  e: Boost,
  today: number,
  exact: boolean,
): number | null {
  if (basePaise <= 0) return null
  if (boosted(basePaise, today, e) === points) return today
  const whole = Array.from({ length: MAX_RATE }, (_, i) => i + 1)
    .filter((r) => boosted(basePaise, r, e) === points)
    .sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0]
  if (whole !== undefined) return whole
  if (exact) return null
  const multiplier = (e.multiplierBp ?? 10_000) / 10_000
  const before = multiplier > 0 ? Math.ceil((points - (e.bonusPoints ?? 0)) / multiplier) : 0
  // A hair over, so rounding down lands on the same points.
  return before > 0 ? ((before * 10_000) / basePaise) * (1 + 1e-9) : null
}

/**
 * The terms an order entry earned under. Saved on entries since 0314; for an older one they are
 * worked out from its points: the rate that gives them on what the order was worth at that time
 * (credited: less the refunds made by then; waiting: before `refundId`, the refund being handled).
 * A waiting entry no rate explains was edited since, so today's rule stands, as it always did.
 */
export async function termsOfEntry(
  ctx: StoreContext,
  e: EntryRow,
  settings: LoyaltySettings,
  refundId?: string,
): Promise<LoyaltyEarnTerms> {
  if (e.earnTerms) return e.earnTerms
  const { terms } = await earnTermsNow(ctx, settings)
  if (!e.orderId) return terms
  const credited = e.status === 'credited'
  const then = await orderPointsBase(ctx, e.orderId, {
    ...terms,
    ...(credited ? { refundsBy: e.creditedAt } : { exceptRefundId: refundId }),
  })
  const exact = !credited && terms.pointsPer100 > 0
  const rate = rateFor(e.points, then?.basePaise ?? 0, e, terms.pointsPer100, exact)
  return rate === null ? terms : { ...terms, pointsPer100: rate }
}
