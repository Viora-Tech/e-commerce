/** SOURCE OF TRUTH: Meta ads results math — WHAT: spend with Meta's 18% GST, return per ₹1, cost per order, the Raise / Keep / Lower budget hint / WHY: the owner's 23 Dec rules in one pure place, so every page and test reads the same numbers */

/** Meta adds 18% GST on top of what it bills Indian advertisers; the real cost is spend × 1.18. */
export const META_GST_RATE = 0.18

/** Hints look at the last 7 days only. */
export const HINT_DAYS = 7
/** Fewer orders than this in those 7 days says nothing yet: "Not enough data". */
export const HINT_MIN_ORDERS = 3
/** ₹3 or more back for every ₹1 spent (with GST): suggest raising the budget. */
export const HINT_RAISE_AT = 3
/** Less than ₹1.5 back for every ₹1: suggest lowering it. */
export const HINT_LOWER_BELOW = 1.5
/** A suggested change never moves the budget more than 20% at a time. */
export const HINT_STEP = 0.2

export type BudgetHint = 'raise' | 'keep' | 'lower' | 'not_enough'

/** Spend as Meta bills it (before GST) → what the merchant really pays, in paise. */
export function withGst(spendPaise: number): number {
  return Math.round(spendPaise * (1 + META_GST_RATE))
}

/** Rupees of sales for every rupee of spend (with GST), two decimals; null with no spend. */
export function returnPerRupee(salesPaise: number, spendWithGstPaise: number): number | null {
  if (spendWithGstPaise <= 0) return null
  return Math.round((salesPaise / spendWithGstPaise) * 100) / 100
}

/** Spend (with GST) for each counted order, in paise; null with no orders. */
export function costPerOrder(spendWithGstPaise: number, orders: number): number | null {
  if (orders <= 0) return null
  return Math.round(spendWithGstPaise / orders)
}

/**
 * The budget hint for one campaign from its last 7 days. Hints only: Koomerce never changes a
 * budget. Needs 3 counted orders; then Raise at ₹3 back per ₹1 or more, Lower under ₹1.5, Keep
 * in between.
 */
export function budgetHint(input: {
  orders: number
  salesPaise: number
  spendWithGstPaise: number
}): BudgetHint {
  if (input.orders < HINT_MIN_ORDERS || input.spendWithGstPaise <= 0) return 'not_enough'
  // The exact ratio, not the two-decimal one shown: ₹2.999 back is still under ₹3.
  const back = input.salesPaise / input.spendWithGstPaise
  if (back >= HINT_RAISE_AT) return 'raise'
  if (back < HINT_LOWER_BELOW) return 'lower'
  return 'keep'
}

/**
 * The daily budget to try next (20% up for Raise, 20% down for Lower), rounded to ₹10; null
 * for Keep, Not enough data, or a campaign with its budget on the ad sets.
 */
export function suggestedBudget(hint: BudgetHint, dailyBudgetPaise: number | null): number | null {
  if (!dailyBudgetPaise || (hint !== 'raise' && hint !== 'lower')) return null
  const factor = hint === 'raise' ? 1 + HINT_STEP : 1 - HINT_STEP
  return Math.round((dailyBudgetPaise * factor) / 1000) * 1000
}

/** Percent change against the period before; null when there was nothing before. */
export function adsTrend(now: number, before: number): number | null {
  if (before === 0) return now === 0 ? 0 : null
  return Math.round(((now - before) / before) * 100)
}
