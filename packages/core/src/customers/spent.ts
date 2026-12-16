/** SOURCE OF TRUTH: a customer's "Amount spent" — WHAT: money actually received from them and kept: each order's paid amount (the total once paid; captured payments while partly paid) minus refunds (ours, and an imported order's `refundedPaise`), never below 0 / WHY: the old sum of order totals counted unpaid COD and fully refunded orders (₹23,048 "spent" by a customer who paid ₹0, called a VIP), and the same figure drives segments, discount eligibility, audiences, the inbox panel and a theme's `customer.total_spent` (audit #132) */
import { type SQL, sql } from 'drizzle-orm'

/** Payment states where the whole order total was received (a refund may follow). */
const PAID = `('paid', 'partially_refunded', 'refunded', 'refund_needed')`

/**
 * One order's received-and-kept amount, for an `"order" o` row. On a replacement order the part
 * paid with the replaced order's money is left out: that order already counts it.
 */
const ORDER_NET_PAID = `greatest(0,
  (case
    when o.payment_status in ${PAID} then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))`

/**
 * "Amount spent" for the customer whose id is `customerId` (a column of the outer query, e.g.
 * sql`${customer.id}`), in paise. Drafts and test orders never count; a cancelled order counts
 * only what was paid and not refunded, which is usually nothing.
 */
export function customerSpentSql(customerId: SQL): SQL<number> {
  return sql<number>`(select coalesce(sum(${sql.raw(ORDER_NET_PAID)}), 0)::int from "order" o
    where o.customer_id = ${customerId} and o.status <> 'draft' and not o.is_test)`
}

/**
 * What every customer of the store has spent, added up (the same per-order amount as
 * `customerSpentSql`, over every counted order that has a customer). One pass over the orders,
 * for store-wide figures such as the average lifetime spend.
 */
export function allCustomersSpentSql(): SQL<number> {
  return sql<number>`(select coalesce(sum(${sql.raw(ORDER_NET_PAID)}), 0)::bigint from "order" o
    where o.customer_id is not null and o.status <> 'draft' and not o.is_test)`
}

/**
 * "Amount spent" counting only orders placed at or after `since` (loyalty VIP tiers over the
 * last 12 months); the same per-order amount as `customerSpentSql`.
 */
export function customerSpentSinceSql(customerId: SQL, since: Date): SQL<number> {
  return sql<number>`(select coalesce(sum(${sql.raw(ORDER_NET_PAID)}), 0)::int from "order" o
    where o.customer_id = ${customerId} and o.status <> 'draft' and not o.is_test
      and o.placed_at >= ${since.toISOString()}::timestamptz)`
}

/**
 * A company's "Amount spent" (Customers > Companies): the same per-order amount as
 * `customerSpentSql`, over the orders of every customer linked to the company, leaving out
 * cancelled orders as well as drafts and test orders. `companyId` is a column of the outer query.
 */
export function companySpentSql(companyId: SQL): SQL<number> {
  return sql<number>`(select coalesce(sum(${sql.raw(ORDER_NET_PAID)}), 0)::bigint from "order" o
    join "customer" c on c.id = o.customer_id
    where c.company_id = ${companyId} and o.status not in ('draft', 'cancelled') and not o.is_test)`
}
