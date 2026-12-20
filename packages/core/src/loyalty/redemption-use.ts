/** SOURCE OF TRUTH: which orders use a reward code — WHAT: whether an order or open checkout holds a redemption's code, marking codes used (order paid or delivered), and opening them again when that order is cancelled / WHY: a cancelled order gives its discount uses back (24 Nov 2026), so the code works again; the redemption must say the same, and only one of "use it again" and "points back" may happen */
import { discount, discountUsage, loyaltyRedemption, order } from '@commerce/db'
import { and, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

/**
 * Whether the code is taken: a use that counts, or one noted by an order that is not cancelled
 * (an open checkout, a restored order). The uses of a cancelled order hold nothing.
 */
export async function codeInUse(ctx: StoreContext, discountId: string): Promise<boolean> {
  const [d] = await ctx.tx
    .select({ used: discount.usedCount })
    .from(discount)
    .where(eq(discount.id, discountId))
  if ((d?.used ?? 0) > 0) return true
  const [use] = await ctx.tx
    .select({ id: discountUsage.id })
    .from(discountUsage)
    .innerJoin(order, eq(order.id, discountUsage.orderId))
    .where(
      and(
        eq(discountUsage.discountId, discountId),
        or(eq(discountUsage.counted, true), ne(order.status, 'cancelled')),
      ),
    )
    .limit(1)
  return use !== undefined
}

/**
 * Marks the reward codes an order used as used (order paid or delivered). A cancelled order
 * uses nothing, so an event that arrives late does not close its code again. Returns how many.
 */
export async function markRedemptionsUsed(ctx: StoreContext, orderId: string): Promise<number> {
  const used = await ctx.tx
    .select({ discountId: discountUsage.discountId })
    .from(discountUsage)
    .innerJoin(order, eq(order.id, discountUsage.orderId))
    .where(and(eq(discountUsage.orderId, orderId), ne(order.status, 'cancelled')))
  const ids = used.map((u) => u.discountId)
  if (ids.length === 0) return 0
  const rows = await ctx.tx
    .update(loyaltyRedemption)
    .set({ status: 'used', orderId })
    .where(
      and(
        inArray(loyaltyRedemption.discountId, ids),
        inArray(loyaltyRedemption.status, ['issued', 'expired']),
      ),
    )
    .returning({ id: loyaltyRedemption.id })
  return rows.length
}

/**
 * Codes whose order was cancelled and that nothing else holds are open again: `issued`, or
 * `expired` past their last day. The shopper can use the code, or staff can cancel it for the
 * points. `orderId` for one order; left out, every one in the store (the sweep). Returns how many.
 */
export async function reopenRedemptions(
  ctx: StoreContext,
  now: Date = new Date(),
  orderId?: string,
): Promise<number> {
  const closed = await ctx.tx
    .select({
      id: loyaltyRedemption.id,
      discountId: loyaltyRedemption.discountId,
      expiresAt: loyaltyRedemption.expiresAt,
    })
    .from(loyaltyRedemption)
    .innerJoin(order, eq(order.id, loyaltyRedemption.orderId))
    .where(
      and(
        eq(loyaltyRedemption.status, 'used'),
        isNotNull(loyaltyRedemption.discountId),
        eq(order.status, 'cancelled'),
        orderId ? eq(order.id, orderId) : undefined,
      ),
    )
    .limit(200)
    .for('update', { of: loyaltyRedemption })
  let opened = 0
  for (const r of closed) {
    if (!r.discountId || (await codeInUse(ctx, r.discountId))) continue
    await ctx.tx
      .update(loyaltyRedemption)
      .set({
        status: r.expiresAt && r.expiresAt.getTime() <= now.getTime() ? 'expired' : 'issued',
        orderId: null,
      })
      .where(eq(loyaltyRedemption.id, r.id))
    opened += 1
  }
  return opened
}

/** Whether staff took this reward code back for its points, so no order may use it any more. */
export async function rewardCodeTakenBack(ctx: StoreContext, discountId: string): Promise<boolean> {
  const [r] = await ctx.tx
    .select({ one: sql<number>`1` })
    .from(loyaltyRedemption)
    .where(
      and(eq(loyaltyRedemption.discountId, discountId), eq(loyaltyRedemption.status, 'cancelled')),
    )
    .limit(1)
  return r !== undefined
}
