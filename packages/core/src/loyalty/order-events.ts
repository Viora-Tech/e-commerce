/** SOURCE OF TRUTH: what loyalty does when an order moves — WHAT: the steps for an order paid, delivered, or with money going back (refund, cancel, RTO), as the app's hooks run them / WHY: an order can be delivered before it is paid and refunded in several ways; each route must reach the same steps, and every step can run twice */
import { order } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { deliveredAtFor } from '../returns/order-facts'
import { planOrderPoints, reverseOrderPoints } from './earn'
import { planFirstOrderBonus } from './grants'
import { markRedemptionsUsed, reopenRedemptions } from './redemption-use'
import { referralOrderDelivered, undoOrderReferral } from './referrals'
import type { LoyaltySettings } from './settings'

/** Delivered: the order's points, the first order bonus and a friend's referral start waiting. */
export async function loyaltyOrderDelivered(
  ctx: StoreContext,
  orderId: string,
  settings: LoyaltySettings,
  now: Date = new Date(),
  /** When it reached the shopper, when that was earlier: the return window runs from then. */
  deliveredAt: Date = now,
) {
  await markRedemptionsUsed(ctx, orderId)
  await planFirstOrderBonus(ctx, orderId, settings, now, deliveredAt)
  await referralOrderDelivered(ctx, orderId, settings, now, deliveredAt)
  return planOrderPoints(ctx, orderId, settings, now, deliveredAt)
}

/**
 * Paid: its reward codes count as used. An order that was delivered first earned nothing then
 * (unpaid), so its points start waiting now. Cash on delivery earned on delivery already.
 */
export async function loyaltyOrderPaid(
  ctx: StoreContext,
  orderId: string,
  settings: LoyaltySettings,
  now: Date = new Date(),
) {
  const [o] = await ctx.tx
    .select({
      id: order.id,
      deliveredAt: order.deliveredAt,
      paymentMethod: order.paymentMethod,
      fulfillmentStatus: order.fulfillmentStatus,
    })
    .from(order)
    .where(eq(order.id, orderId))
  if (o?.fulfillmentStatus !== 'delivered' || o.paymentMethod === 'cod') {
    await markRedemptionsUsed(ctx, orderId)
    return null
  }
  const deliveredAt = (await deliveredAtFor(ctx, o)) ?? now
  return loyaltyOrderDelivered(ctx, orderId, settings, now, deliveredAt)
}

/**
 * A refund, cancel or RTO: the order's own points, the reward of whoever referred its buyer, and
 * (cancelled only) the reward codes it used open again.
 */
export async function loyaltyMoneyBack(
  ctx: StoreContext,
  orderId: string,
  settings: LoyaltySettings,
  opts: { voided?: boolean; refundId?: string | undefined } = {},
  now: Date = new Date(),
): Promise<void> {
  await reverseOrderPoints(ctx, orderId, settings, now, opts)
  await undoOrderReferral(ctx, orderId, settings, now, opts)
  await reopenRedemptions(ctx, now, orderId)
}
