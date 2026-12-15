/**
 * SOURCE OF TRUTH: what "sales" means — WHAT the order filter and money sums every sales number
 * reads: Home's sales and goal ring, the AI's salesSummary and the custom analytics query /
 * WHY the Ask AI audit (5 Dec) found three different "net sales" giving three different
 * November totals. One rule now (owner, 5 Nov): orders and sales leave out cancelled, draft and
 * test orders.
 *
 * - Sales (`TOTAL_SALES`): what shoppers paid on those orders, shipping and GST included. Home's
 *   sales number and goal ring, salesSummary's headline, the query's `total_sales`.
 * - Net sales (`NET_SALES`): the products' price after discounts, before shipping and GST. The
 *   query's `net_sales` and salesSummary's second line.
 * - A replacement order ("Mark as replacement") counts only its new money, and is not one more
 *   order when it brought none (core order/replacement-sql.ts).
 * Refunds are their own number (money sent back, dated when sent), never taken off either.
 */
import { countsAsOrder, newMoney, notTestOrder } from '@commerce/core'
import { order } from '@commerce/db'
import { and, ne, type SQL, sql } from 'drizzle-orm'

/** Placed, real orders that are not cancelled: what every sales number counts. */
export const SALES_ORDER = and(
  ne(order.status, 'draft'),
  ne(order.status, 'cancelled'),
  notTestOrder,
) as SQL

/** Placed, real orders, cancelled ones included (for cancel rates). */
export const PLACED_ORDER = and(ne(order.status, 'draft'), notTestOrder) as SQL

/** A cancelled order, as a FILTER condition. */
export const CANCELLED = sql`${order.status} = 'cancelled'`

/** Sales: what shoppers paid, over the rows in scope. */
export const TOTAL_SALES = sql<number>`coalesce(sum(${newMoney(order.totalPaise)}), 0)::bigint`

/** Net sales: product prices after discounts, before shipping and GST. */
export const NET_SALES = sql<number>`coalesce(sum(${newMoney(sql`(${order.subtotalPaise} - ${order.discountPaise})`)}), 0)::bigint`

/** How many orders: a replacement with no new money is not one more. */
export const ORDER_COUNT = sql<number>`(count(*) filter (where ${countsAsOrder}))::int`
