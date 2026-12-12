/** SOURCE OF TRUTH: test order exclusion and purge — WHAT `order.isTest` rows are (paid through a gateway on its TEST keys, no real money) / WHY analytics, reports, customer stats and GST invoices leave them out, while the orders list still shows them and "Delete test orders" removes them with their dependent rows */
import { giftCard, order } from '@commerce/db'
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { purgeOrderRows } from './order-purge'
import { cancelOrder } from './status'

/** Where-clause fragment: true for real orders, false for test-mode ones. */
/**
 * A storefront checkout whose online payment never finished: the shopper closed Razorpay or
 * Cashfree. We create the order before the gateway opens, Shopify after it pays, so until it
 * pays it is not a sale: it sits under the Orders list's "Payment pending" tab until the expiry
 * cancels it. COD and manual UPI or bank orders are real orders and stay out of this, as does an
 * authorised card (manual capture). Every part is non-null, so `not` of it is never null.
 */
export const paymentNotFinished = sql`(${order.cartId} is not null and ${order.checkoutPaidAt} is null and ${order.importedFrom} is null and coalesce(${order.paymentMethod}, 'manual') not in ('cod', 'manual') and ${order.paymentStatus} <> 'authorized' and ${order.status} in ('open', 'cancelled'))`
export const paymentFinished = sql`not ${paymentNotFinished}`

const notTest: SQL = eq(order.isTest, false)

/** Orders that count as sales and history: real money, not test keys or an abandoned checkout. */
export const notTestOrder = and(notTest, paymentFinished) as SQL

export { discountReleases } from './order-purge'

/** The store's test orders that the purge may touch: this store, `is_test` only. */
const testOrderScope = (storeId: string) => and(eq(order.storeId, storeId), eq(order.isTest, true))

/** How many test orders the store has ("Delete test orders" shows only when there are some). */
export async function countTestOrders(ctx: StoreContext): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(order)
    .where(testOrderScope(ctx.storeId))
  return row?.n ?? 0
}

/**
 * "Delete test orders": remove every order of this store paid on a gateway's test keys,
 * with the rows that point at it. Live ones are cancelled first, so the stock their
 * parcels hold and any gift card balance they spent go back. A gift card a test order
 * sold is disabled (it was bought with no real money) and kept, unlinked; gift card
 * ledger rows and marketing runs are kept and unlinked; GST documents without a number
 * (packing slips, confirmations, queued drafts) go, numbered ones are never deleted.
 * Every statement is scoped to the store and to the test order ids read under
 * `is_test = true`, so a real order is never touched. Returns how many orders went.
 */
export async function deleteTestOrders(ctx: StoreContext): Promise<number> {
  const { tx, storeId } = ctx
  const rows = await tx
    .select({ id: order.id, status: order.status })
    .from(order)
    .where(testOrderScope(storeId))
    .for('update')
  if (rows.length === 0) return 0
  const ids = rows.map((r) => r.id)

  for (const r of rows) {
    if (r.status !== 'cancelled' && r.status !== 'draft') {
      await cancelOrder(ctx, r.id, { notifyCustomer: false })
    }
  }

  // Cards a test order sold were never paid for: disabled (and unlinked by the purge).
  await tx
    .update(giftCard)
    .set({ disabledAt: sql`coalesce(${giftCard.disabledAt}, now())`, updatedAt: new Date() })
    .where(
      and(
        eq(giftCard.storeId, storeId),
        inArray(giftCard.orderId, ids),
        isNull(giftCard.disabledAt),
      ),
    )
  await purgeOrderRows(ctx, ids)
  const gone = await tx
    .delete(order)
    .where(and(testOrderScope(storeId), inArray(order.id, ids)))
    .returning({ id: order.id })
  return gone.length
}
