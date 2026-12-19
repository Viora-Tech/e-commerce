import { formatInZone } from '@commerce/dates'
import type { customersCopy } from '@/data/customers'
import { serverDate } from '@/lib/server-date'
import { fill } from './copy'
import { count } from './format'
import type { CustomerDetail, CustomerListItem } from './people-types'

type Copy = typeof customersCopy

const DAY_MS = 86_400_000
/** The server counts "new" over the same 30 days. */
const NEW_DAYS = 30

/** "6 orders", "1 order", "No orders yet". */
export function ordersWord(n: number, copy: Copy): string {
  if (n === 0) return copy.noOrders
  return n === 1 ? copy.orderOne : fill(copy.orders, { n: count(n) })
}

/** The name on a customer's row; an email or phone stands in when they gave no name. */
export function customerName(
  c: { name: string | null; email: string | null; phone?: string | null },
  copy: Copy,
): string {
  return c.name?.trim() || c.email || c.phone || copy.unnamed
}

export type CustomerMark = 'repeat' | 'new' | 'business'

/** The chips of a customer row: bought again, joined in the last 30 days, buys with a GSTIN. */
export function customerMarks(
  c: Pick<CustomerListItem, 'orderCount' | 'createdAt' | 'hasGstin'>,
  now: Date = new Date(),
): CustomerMark[] {
  const marks: CustomerMark[] = []
  if (c.orderCount > 1) marks.push('repeat')
  if (now.getTime() - serverDate(c.createdAt).getTime() < NEW_DAYS * DAY_MS) marks.push('new')
  if (c.hasGstin) marks.push('business')
  return marks
}

type Facts = {
  orders: Pick<CustomerDetail['orders'][number], 'status' | 'paymentMethod' | 'isTest'>[]
  orderEvents: Pick<CustomerDetail['orderEvents'][number], 'kind' | 'rto'>[]
}

/** What the hero card says about the orders: how many were prepaid, sent back or undelivered. */
export function customerFacts({ orders, orderEvents }: Facts) {
  const real = orders.filter((o) => !o.isTest && o.status !== 'cancelled' && o.paymentMethod)
  const back = orderEvents.filter((e) => e.kind === 'return')
  return {
    withMethod: real.length,
    prepaid: real.filter((o) => o.paymentMethod !== 'cod').length,
    returns: back.filter((e) => !e.rto).length,
    undelivered: back.filter((e) => e.rto).length,
  }
}

/** "Mar 2025", in the store's zone. */
export function monthYear(at: Date | string): string {
  return formatInZone(serverDate(at), { month: 'short', year: 'numeric' })
}
