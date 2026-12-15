/** SOURCE OF TRUTH: REPLACEMENT_RULE, newMoney, newMoneyOf, newMoneyPaise, countsAsOrder,
 *   countsAsOrderOf, countsAsNewOrder
 * WHAT:  REPLACEMENT_RULE, the one rule every sales figure follows for an order marked as a
 *        replacement ("Mark as replacement", order/replacement.ts): each rupee counts once.
 *        `order.carried_over_paise` is how much of the replacement's total is the replaced
 *        order's money, which that order already counts.
 *          money  = the amount less its carried-over share (`newMoney`). A replacement paid only
 *                   with the old order's money is ₹0; one where the customer paid ₹500 more is ₹500
 *          orders = a replacement with no new money is not one more order (`countsAsOrder`)
 *          GST    = never scaled: GST figures keep every order as invoiced
 *        An ordinary order has null there, so its figures are exactly what they were.
 * WHY:   #1559 was faulty and its credit paid for #2601, which counted as a second sale.
 * WHERE: every query that adds up sales or counts orders (core, api reports, analytics, Ask AI).
 */
import { order } from '@commerce/db'
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm'

/**
 * One order's amount (its total, subtotal, a line's price…) less the carried-over share of it.
 * A free replacement (total ₹0) is ₹0 in every column: its price and its discount both drop out.
 */
export const newMoney = (amount: SQLWrapper): SQL<number> =>
  sql<number>`(case when ${order.carriedOverPaise} is null then ${amount} else coalesce(${amount} - round(${amount}::numeric * ${order.carriedOverPaise} / nullif(${order.totalPaise}, 0))::int, 0) end)`

/** True unless the order is a replacement that brought no new money. Never null. */
export const countsAsOrder: SQL<boolean> = sql<boolean>`(${order.carriedOverPaise} is null or ${order.carriedOverPaise} < ${order.totalPaise})`

/** `newMoney` for hand-written SQL that names the order row by an alias (`o`). */
export const newMoneyOf = (alias: string, amount: SQLWrapper): SQL<number> => {
  const o = sql.raw(alias)
  return sql<number>`(case when ${o}.carried_over_paise is null then ${amount} else coalesce(${amount} - round(${amount}::numeric * ${o}.carried_over_paise / nullif(${o}.total_paise, 0))::int, 0) end)`
}

/** `countsAsOrder` for hand-written SQL that names the order row by an alias. */
export const countsAsOrderOf = (alias: string): SQL<boolean> => {
  const o = sql.raw(alias)
  return sql<boolean>`(${o}.carried_over_paise is null or ${o}.carried_over_paise < ${o}.total_paise)`
}

/** `newMoney` for figures already read into code. */
export function newMoneyPaise(
  amountPaise: number,
  o: { totalPaise: number; carriedOverPaise: number | null },
): number {
  if (o.carriedOverPaise === null) return amountPaise
  if (o.totalPaise <= 0) return 0
  return amountPaise - Math.round((amountPaise * o.carriedOverPaise) / o.totalPaise)
}

/** `countsAsOrder` for an order already read into code. */
export const countsAsNewOrder = (o: { totalPaise: number; carriedOverPaise: number | null }) =>
  o.carriedOverPaise === null || o.carriedOverPaise < o.totalPaise
