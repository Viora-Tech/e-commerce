/**
 * The price and cost lines `productDetails` gives the model for each variant. Pure.
 *
 * Ask AI, 9 Dec: the tool sent prices only, so the model said a product had "no cost price set"
 * while the variant held one (its weighted average landed cost), and it took profit as price −
 * cost, counting the GST inside an Indian price as profit. Each variant now says its cost price
 * (or plainly that none is set), the price before GST, and the profit per piece before GST,
 * the way Analytics › Profit counts sales (PROFIT_FORMULA, order/profit.ts).
 */
import type { Fact } from '../store-tools'

export type VariantPriceRow = {
  title: string
  pricePaise: number | null
  mrpPaise: number | null
  /** `variant.cost_paise`: the weighted average (landed) cost of one unit. */
  costPaise: number | null
  /** The GST rate inside the price: 0 when the product has no Charge GST or under the composition scheme. */
  gstRatePercent: number
}

/** One unit's price without the GST inside it, rounded to the paisa. */
export function priceBeforeGst(pricePaise: number, gstRatePercent: number): number {
  const rate = Math.max(0, gstRatePercent)
  return Math.round((pricePaise * 100) / (100 + rate))
}

export function variantPriceFacts(
  rows: readonly VariantPriceRow[],
  fmt: { money: (paise: number) => string; title: (text: string) => string },
): Fact[] {
  const facts: Fact[] = []
  for (const v of rows) {
    const of = v.title === 'Default' ? '' : `, ${fmt.title(v.title)}`
    facts.push({
      label: `Price${of}`,
      value:
        v.pricePaise == null
          ? 'not set yet'
          : `${fmt.money(v.pricePaise)}${v.mrpPaise ? ` (MRP ${fmt.money(v.mrpPaise)})` : ''}${v.gstRatePercent > 0 ? `, GST ${v.gstRatePercent}% included` : ''}`,
    })
    facts.push({
      label: `Cost price${of}`,
      value:
        v.costPaise == null
          ? 'not set on this variant (no cost price)'
          : `${fmt.money(v.costPaise)} per piece (weighted average landed cost)`,
    })
    if (v.pricePaise == null || v.costPaise == null) continue
    const before = priceBeforeGst(v.pricePaise, v.gstRatePercent)
    if (v.gstRatePercent > 0)
      facts.push({ label: `Price before GST${of}`, value: fmt.money(before) })
    facts.push({
      label: `Profit per piece before GST${of}`,
      value: `${fmt.money(before - v.costPaise)} (price before GST − cost price; before discounts, shipping, packing and fees)`,
    })
  }
  return facts
}
