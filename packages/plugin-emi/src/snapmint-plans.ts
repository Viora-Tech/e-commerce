import type { EmiPlan } from '@commerce/blocks'

/*
 * Snapmint's plan math, as Snapmint's own product-page widget does it. Pure and free of zod,
 * so the storefront's buy box runs it in the browser for whichever variant is selected.
 *
 * Source: the merchant widget script Snapmint serves for each merchant id
 * (`https://checkout-merchant.snapmint.com/js/v1/<merchant id>`, the script Snapmint's
 * merchants load on their product pages). It carries the merchant's plans as
 * `{ tenure, dpPercent, minAmount, maxAmount, emiPercent }` (percent of the price, amounts in
 * rupees) and, for a price between a plan's min and max amount, shows
 * `round(price × dpPercent / 100)` now and `round(price × emiPercent / 100)` a month for
 * `tenure` months, in whole rupees.
 */

/** One of the merchant's Snapmint plans, read from Snapmint's merchant script (`snapmint-script.ts`). */
export type SnapmintPlanTerms = {
  months: number
  /** Paid at checkout, percent of the price. */
  downPaymentPercent: number
  /** Each monthly instalment, percent of the price. */
  instalmentPercent: number
  /** The plan applies to prices from `minRupees` to `maxRupees`, both included. */
  minRupees: number
  maxRupees: number
}

/** Rounding slack for percentages written with two decimals (33.33 × 3 = 99.99). */
const PERCENT_SLACK = 0.01

/** Whole rupees, in paise, as Snapmint's widget rounds. */
const rupeesOf = (paise: number) => Math.round(paise / 100) * 100

/**
 * Snapmint's plans for a price: each plan whose price range takes it, shortest first, with
 * the down payment, the monthly amount and whether it adds to the price. Empty when no plan
 * takes the price (Snapmint shows nothing then).
 */
export function snapmintPlansFor(
  pricePaise: number,
  terms: readonly SnapmintPlanTerms[],
): EmiPlan[] {
  if (!Number.isFinite(pricePaise) || pricePaise <= 0) return []
  const rupees = pricePaise / 100
  const byMonths = new Map<number, EmiPlan>()
  for (const t of terms) {
    if (rupees < t.minRupees || rupees > t.maxRupees) continue
    const monthlyPaise = rupeesOf((pricePaise * t.instalmentPercent) / 100)
    if (monthlyPaise <= 0) continue
    const totalPercent = t.downPaymentPercent + t.instalmentPercent * t.months
    const noCost = totalPercent <= 100 + PERCENT_SLACK
    const extraPaise = noCost ? null : rupeesOf((pricePaise * (totalPercent - 100)) / 100)
    byMonths.set(t.months, {
      months: t.months,
      monthlyPaise,
      downPaymentPaise:
        t.downPaymentPercent > 0 ? rupeesOf((pricePaise * t.downPaymentPercent) / 100) : null,
      noCost,
      extraPaise: extraPaise && extraPaise > 0 ? extraPaise : null,
    })
  }
  return [...byMonths.values()].sort((a, b) => a.months - b.months)
}
