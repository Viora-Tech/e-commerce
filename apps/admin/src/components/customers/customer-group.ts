import { ACTIVE_WINDOW_DAYS } from '@/data/customers'

/** Orders it takes to count as loyal. */
export const LOYAL_ORDERS = 3

const DAY_MS = 86_400_000

export type CustomerGroup =
  | { kind: 'new' }
  | { kind: 'returning' }
  | { kind: 'loyal'; orders: number }
  | { kind: 'atRisk'; days: number }

type GroupTotals = { orderCount: number; lastOrderAt: Date | string | null }

/**
 * The customer's group for the strip under the header, from their orders alone: someone who
 * ordered before but not inside the active window is at risk; otherwise three or more orders is
 * loyal, two is returning, and one or none is new.
 */
export function customerGroup(totals: GroupTotals, now = new Date()): CustomerGroup {
  const { orderCount, lastOrderAt } = totals
  if (orderCount === 0 || !lastOrderAt) return { kind: 'new' }
  const days = Math.floor((now.getTime() - new Date(lastOrderAt).getTime()) / DAY_MS)
  if (days >= ACTIVE_WINDOW_DAYS) return { kind: 'atRisk', days }
  if (orderCount >= LOYAL_ORDERS) return { kind: 'loyal', orders: orderCount }
  if (orderCount === 2) return { kind: 'returning' }
  return { kind: 'new' }
}
