/** SOURCE OF TRUTH: gstInsideTotal, estimatedGst, NO_STORE_GST
 * WHAT:  The GST inside a tax-inclusive order that saved none, from its lines' GST rates.
 *        Pure, no database (re-exported by order/profit.ts, so `@commerce/core/profit`).
 * WHY:   Orders imported from Shopify and orders placed before Charge GST was on have
 *        `order.tax_paise = 0`, yet their prices had GST inside; counting it as sales overstated
 *        profit (#2445: ₹26,361 showed as net sales, really ₹22,340 before 18% GST).
 * WHERE: order/profit-service.ts uses it for domestic GST orders with no saved tax.
 */
import { chargedGstRate } from '../tax/settings'

/** One line of a tax-inclusive order for {@link gstInsideTotal}. */
export type GstRateLine = { grossPaise: number; ratePercent: number }

/**
 * The GST inside a tax-inclusive total, from each line's rate: the lines' blended GST share
 * (gross × rate ÷ (100 + rate), weighted by gross) applied to the whole total, so shipping
 * and discounts carry the same share as the goods. ₹26,361 all at 18% → ₹4,021.17 → 402,117.
 */
export function gstInsideTotal(totalPaise: number, lines: readonly GstRateLine[]): number {
  const total = Math.max(0, totalPaise)
  let gross = 0
  let gst = 0
  for (const l of lines) {
    const g = Math.max(0, l.grossPaise)
    const r = Math.max(0, l.ratePercent)
    gross += g
    gst += (g * r) / (100 + r)
  }
  if (total === 0 || gross === 0) return 0
  return Math.round((total * gst) / gross)
}

/** GST the store charges when a product names no rate (Settings › Taxes & GST). */
export type StoreGstRates = { ratePercent: number; composition: boolean }

/** No store row: the usual 18%. */
export const NO_STORE_GST: StoreGstRates = { ratePercent: 18, composition: false }

/**
 * The GST inside an order that saved none, from each line's rate: the rate the line was placed
 * with when it has one, else its product's (variant, else product, else the store default), as
 * checkout would charge it today; gift cards and products without Charge GST carry none.
 * A line whose product is gone uses the store default. Prices include GST.
 */
export function estimatedGst(
  totalPaise: number,
  lines: readonly {
    quantity: number
    unitPricePaise: number
    giftCard: boolean
    lineGstRate: number | null
    taxable: boolean | null
    productGstRate: number | null
  }[],
  rates: StoreGstRates,
): number {
  if (rates.composition) return 0
  const rated: GstRateLine[] = lines.map((l) => ({
    grossPaise: l.quantity * l.unitPricePaise,
    ratePercent: l.giftCard
      ? 0
      : l.lineGstRate !== null && l.lineGstRate > 0
        ? l.lineGstRate
        : l.taxable === false
          ? 0
          : chargedGstRate(l.productGstRate ?? rates.ratePercent, rates),
  }))
  // No priced lines (an import without line prices): the whole total at the store rate.
  if (!rated.some((l) => l.grossPaise > 0)) {
    return gstInsideTotal(totalPaise, [{ grossPaise: totalPaise, ratePercent: rates.ratePercent }])
  }
  return gstInsideTotal(totalPaise, rated)
}
