/** SOURCE OF TRUTH: the signed-in shopper for imported themes — WHAT: the Liquid `customer` global's data (name, email, phone, tags, order count and spend, default address, saved address count) read in one query / WHY: Shopify themes show "Sign in" or the shopper's orders and wishlist by whether `customer` is set; a signed-in shopper must see their own account, never someone else's (the storefront never caches a render that read it) */
import { customer, type StoreTx } from '@commerce/db'
import { type MarketPricing, presentmentCents } from '@commerce/money'
import { eq, sql } from 'drizzle-orm'
import type { SignedInCustomer } from '../accounts/auth'
import { customerSpentSql } from '../customers/spent'
import type { LiquidCustomerData } from './drops'

/** Orders that count toward `orders_count` and `total_spent`, as on the admin's customer page. */
// Written out in full: in a one-table select Drizzle drops the table names, so `"customer_id" =
// "id"` inside a subquery compared the order's (or address's) own id and every count was 0.
const PLACED = sql`o.customer_id = "customer"."id" and o.status not in ('draft', 'cancelled') and not o.is_test`

/**
 * `who` as Liquid reads them, with their orders and addresses counted in the same query. Null
 * when the row is gone (erased since the session was read). Spend is priced in the page's market.
 */
export async function loadLiquidCustomer(
  tx: StoreTx,
  who: SignedInCustomer,
  pricing: MarketPricing | null,
): Promise<LiquidCustomerData | null> {
  const [row] = await tx
    .select({
      tags: customer.tags,
      defaultAddress: customer.defaultAddress,
      ordersCount: sql<number>`(select count(*)::int from "order" o where ${PLACED})`,
      totalSpent: customerSpentSql(sql`"customer"."id"`),
      addressesCount: sql<number>`(select count(*)::int from "customer_address" ca where ca.customer_id = "customer"."id")`,
    })
    .from(customer)
    .where(eq(customer.id, who.id))
  if (!row) return null
  const a = row.defaultAddress
  return {
    id: who.id,
    email: who.email,
    name: who.name,
    phone: who.phone,
    acceptsMarketing: who.acceptsMarketing,
    tags: row.tags,
    ordersCount: Number(row.ordersCount),
    totalSpent: presentmentCents(Number(row.totalSpent), pricing),
    defaultAddress: a
      ? {
          name: a.name,
          line1: a.line1,
          line2: a.line2 ?? null,
          city: a.city,
          stateCode: a.stateCode,
          pincode: a.pincode,
          country: a.country ?? 'IN',
        }
      : null,
    addressesCount: Number(row.addressesCount),
  }
}
