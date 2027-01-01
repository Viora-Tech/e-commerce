import type { ReportRow } from '@commerce/api'

/** The Product payback table's filters, sortable columns and row reading. */

export type PaybackFilter = 'all' | 'paid' | 'notYet' | 'slow' | 'loss' | 'noCost'

export type PaybackSortKey =
  | 'product'
  | 'bought'
  | 'sold'
  | 'left'
  | 'putIn'
  | 'back'
  | 'profitSoFar'
  | 'payback'

export type PaybackSort = { key: PaybackSortKey; desc: boolean }

export const DEFAULT_SORT: PaybackSort = { key: 'putIn', desc: true }

export const isPaid = (row: ReportRow) => row.values.paybackStatus === 'paidBack'
export const isSlow = (row: ReportRow) => row.values.paybackStatus === 'slow'
export const isNoCost = (row: ReportRow) => row.values.paybackStatus === 'noCost'
/** Profit so far below 0: never Paid back, may also be Slow. */
export const isLoss = (row: ReportRow) => row.values.loss === 1

export function filterRows(rows: readonly ReportRow[], filter: PaybackFilter): ReportRow[] {
  if (filter === 'paid') return rows.filter(isPaid)
  if (filter === 'notYet') return rows.filter((r) => !isPaid(r) && !isNoCost(r))
  if (filter === 'slow') return rows.filter(isSlow)
  if (filter === 'loss') return rows.filter(isLoss)
  if (filter === 'noCost') return rows.filter(isNoCost)
  return [...rows]
}

/** Text sorts A to Z; numbers sort with empty (no payback) last either way. */
export function sortRows(rows: readonly ReportRow[], sort: PaybackSort): ReportRow[] {
  const dir = sort.desc ? -1 : 1
  return [...rows].sort((a, b) => {
    const x = a.values[sort.key]
    const y = b.values[sort.key]
    if (typeof x === 'string' || typeof y === 'string') {
      return String(x ?? '').localeCompare(String(y ?? '')) * dir
    }
    if (x === null || x === undefined) return y === null || y === undefined ? 0 : 1
    if (y === null || y === undefined) return -1
    return (x - y) * dir
  })
}

/** Pressing the sorted column flips it; a new column starts largest first (text: A to Z). */
export function nextSort(current: PaybackSort, key: PaybackSortKey): PaybackSort {
  if (current.key === key) return { key, desc: !current.desc }
  return { key, desc: key !== 'product' }
}
