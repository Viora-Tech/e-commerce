import { serverDate } from './server-date'

/** What the check needs of an order in the list. */
export type WatchedOrder = {
  id: string
  placedAt: Date | string
  status: string
  isTest?: boolean | null
  totalPaise: number
}

/** A list with nothing seen before (another store, a reload) only counts orders this new. */
const JUST_NOW_MS = 5 * 60_000

/**
 * The orders that arrived since the last look, newest first: the rows above the first one already
 * seen. Test and cancelled orders, and those under the phone's "Only orders above", stay quiet.
 */
export function arrivedOrders<T extends WatchedOrder>(
  items: T[],
  seen: ReadonlySet<string>,
  minTotalPaise: number | null,
  now: number = Date.now(),
): T[] {
  const firstSeen = items.findIndex((o) => seen.has(o.id))
  const top =
    firstSeen === -1
      ? items.filter((o) => now - serverDate(o.placedAt).getTime() < JUST_NOW_MS)
      : items.slice(0, firstSeen)
  return top.filter(
    (o) => !o.isTest && o.status !== 'cancelled' && o.totalPaise >= (minTotalPaise ?? 0),
  )
}
