import { margin } from './form-state'

/** The read-only Profit and Margin boxes of the pricing card, as text. */
export type ProfitMarginText = { profit: string; margin: string }

/**
 * Profit (price minus cost) and margin (profit over price) for the Profit and Margin boxes,
 * worked out from the typed price and cost. Both read `empty` (the "—" glyph) while there is no
 * cost or no price to work them out from.
 */
export function profitMarginText(
  price: string,
  cost: string,
  money: (paise: number) => string,
  empty: string,
): ProfitMarginText {
  const figures = cost.trim() === '' ? null : margin(price, cost)
  if (!figures) return { profit: empty, margin: empty }
  return { profit: money(figures.profitPaise), margin: `${figures.pct}%` }
}
