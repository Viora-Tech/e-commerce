/** SOURCE OF TRUTH: the Orders filter sheet
 * WHAT:  The four questions of the sheet, as the admin list's own filters.
 * WHY:   The same filter gives the same orders on the phone and on the web.
 * WHERE: app/(app)/(tabs)/orders.tsx, components/orders-filter-sheet.tsx and hooks/use-orders.ts.
 */
import { startOfDay } from '@commerce/dates'
import type { OrdersListInput } from './types'

export const PAY_CHOICES = ['any', 'cod', 'prepaid'] as const
export const PARCEL_CHOICES = [
  'any',
  'waiting',
  'shipped',
  'delivered',
  'returned',
  'held',
] as const
export const PLACED_CHOICES = ['any', 'today', 'week', 'month'] as const
export const PLACE_CHOICES = ['any', 'india', 'abroad'] as const

export type OrderFilter = {
  pay: (typeof PAY_CHOICES)[number]
  parcel: (typeof PARCEL_CHOICES)[number]
  placed: (typeof PLACED_CHOICES)[number]
  place: (typeof PLACE_CHOICES)[number]
}

export const NO_FILTER: OrderFilter = { pay: 'any', parcel: 'any', placed: 'any', place: 'any' }

const PARCEL: Record<OrderFilter['parcel'], Partial<OrdersListInput>> = {
  any: {},
  waiting: { fulfillmentStatus: ['unfulfilled', 'partially_fulfilled'] },
  shipped: { fulfillmentStatus: ['fulfilled', 'shipped'] },
  delivered: { fulfillmentStatus: ['delivered', 'partially_delivered'] },
  returned: { fulfillmentStatus: ['returned'] },
  held: { onHold: true },
}

/** Whole days, today included. */
const DAYS: Record<Exclude<OrderFilter['placed'], 'any'>, number> = { today: 1, week: 7, month: 30 }

/** The filter as `orders.list` takes it; days start at midnight in the store's zone. */
export function filterInput(f: OrderFilter, now: Date = new Date()): Partial<OrdersListInput> {
  return {
    ...(f.pay === 'any' ? {} : { paymentMethod: f.pay }),
    ...PARCEL[f.parcel],
    ...(f.placed === 'any'
      ? {}
      : { placedFrom: startOfDay(now, undefined, 1 - DAYS[f.placed]).toISOString() }),
    ...(f.place === 'any'
      ? {}
      : { destination: f.place === 'india' ? ('india' as const) : ('international' as const) }),
  }
}

/** How many of the four questions are answered. */
export function filterCount(f: OrderFilter): number {
  return Object.values(f).filter((v) => v !== 'any').length
}

/** Asks about the money or the parcel: that is what the tabs are too, so it needs the All tab. */
export function needsAllTab(f: OrderFilter): boolean {
  return f.pay !== 'any' || f.parcel !== 'any'
}

/** A tab was tapped: what it already answers goes back to "any", the days and the place stay. */
export function filterForTab(f: OrderFilter): OrderFilter {
  return { ...f, pay: 'any', parcel: 'any' }
}
