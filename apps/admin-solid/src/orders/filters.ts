import type { ordersContent } from '@/data/orders'
import { orderListFilter } from '@/lib/order-filter'
import type { OrdersSearch } from '~/router'

/*
 * The Orders panel filters this trial ports: Payment, Fulfilment, Payment method and Date, with
 * the same URL names and values as the Next admin (`?payment=paid,unpaid`), so a link works in
 * both. The mapping to the API's `orders.list` input is apps/admin lib/order-list-filters.ts
 * (`orderFilterInput`), which is React-bound (nuqs), so it is repeated here for these four.
 */
export const PAYMENT_FILTERS = ['paid', 'unpaid', 'payment_pending', 'partially_refunded', 'refunded', 'refund_needed'] as const
export const FULFILMENT_FILTERS = ['unfulfilled', 'shipped', 'delivered', 'returned', 'on_hold'] as const
export const METHOD_FILTERS = ['cod', 'prepaid'] as const
export const DATE_FILTERS = ['today', '7d', '30d', '90d'] as const

type Payment = (typeof PAYMENT_FILTERS)[number]
type Fulfilment = (typeof FULFILMENT_FILTERS)[number]

const PAYMENT_STATUSES: Record<Exclude<Payment, 'payment_pending'>, string[]> = {
  paid: ['paid'],
  unpaid: ['unpaid', 'authorized', 'partially_paid'],
  partially_refunded: ['partially_refunded'],
  refunded: ['refunded'],
  refund_needed: ['refund_needed'],
}
const FULFILMENT_STATUSES: Record<Exclude<Fulfilment, 'on_hold'>, string[]> = {
  unfulfilled: ['unfulfilled', 'partially_fulfilled'],
  shipped: ['shipped', 'partially_delivered'],
  delivered: ['delivered'],
  returned: ['returned'],
}
const DAYS = { '7d': 7, '30d': 30, '90d': 90 } as const

/** A comma list from the URL, keeping only known values, in `all`'s order. */
export function picked<K extends string>(all: readonly K[], raw: string | undefined): K[] {
  const set = new Set((raw ?? '').split(','))
  return all.filter((k) => set.has(k))
}

export type FilterKey = 'payment' | 'fulfilment' | 'method' | 'date'

export function filterGroups(copy: typeof ordersContent.filters) {
  return [
    { key: 'payment' as const, label: copy.payment, options: PAYMENT_FILTERS.map((v) => ({ value: v, label: copy.paymentOptions[v] })), single: false },
    { key: 'fulfilment' as const, label: copy.fulfilment, options: FULFILMENT_FILTERS.map((v) => ({ value: v, label: copy.fulfilmentOptions[v] })), single: false },
    { key: 'method' as const, label: copy.method, options: METHOD_FILTERS.map((v) => ({ value: v, label: copy.methodOptions[v] })), single: false },
    { key: 'date' as const, label: copy.date, options: DATE_FILTERS.map((v) => ({ value: v, label: copy.dateOptions[v] })), single: true },
  ]
}

export const allFilters = { payment: PAYMENT_FILTERS, fulfilment: FULFILMENT_FILTERS, method: METHOD_FILTERS, date: DATE_FILTERS }

/** The `orders.listPage` input for the page's URL state. */
export function listInput(s: OrdersSearch, perPage: number, now = new Date()) {
  const payment = picked(PAYMENT_FILTERS, s.payment)
  const fulfilment = picked(FULFILMENT_FILTERS, s.fulfilment)
  const method = picked(METHOD_FILTERS, s.method)
  const date = picked(DATE_FILTERS, s.date)[0]
  const paymentStatus = payment.flatMap((p) => (p === 'payment_pending' ? [] : PAYMENT_STATUSES[p]))
  const fulfillmentStatus = fulfilment.flatMap((f) => (f === 'on_hold' ? [] : FULFILMENT_STATUSES[f]))
  let placedFrom: string | undefined
  if (date) {
    const start = new Date(now)
    if (date === 'today') start.setHours(0, 0, 0, 0)
    else start.setDate(start.getDate() - DAYS[date])
    placedFrom = start.toISOString()
  }
  return {
    page: s.page ?? 1,
    perPage,
    ...(s.query ? { search: s.query } : {}),
    ...orderListFilter(s.status ?? null),
    ...(paymentStatus.length ? { paymentStatus } : {}),
    ...(payment.includes('payment_pending') ? { paymentPending: true } : {}),
    ...(fulfillmentStatus.length ? { fulfillmentStatus } : {}),
    ...(fulfilment.includes('on_hold') ? { onHold: true } : {}),
    ...(method.length === 1 ? { paymentMethod: method[0] } : {}),
    ...(placedFrom ? { placedFrom } : {}),
  } as const
}

export function hasFilters(s: OrdersSearch): boolean {
  return Boolean(s.payment || s.fulfilment || s.method || s.date)
}
