/** SOURCE OF TRUTH: what an order earns points on — WHAT: `orderPointsBase`, the goods paid for less store credit spent and refunds (shipping, GST and excluded product tags per the options), and whether the order earns at all / WHY: order points, the first order bonus and referrals must agree on which orders count, now and as the order stood at an earlier moment */
import { order, orderLine, payment, product, refund, variant } from '@commerce/db'
import { and, eq, inArray, lte, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { countsAsNewOrder } from '../order/replacement-sql'
import { STORE_CREDIT_PROVIDER } from '../payments/split-tender'
import { swappedNotReturned } from '../returns/order-facts'

/** Paid in full, or cash on delivery (paid at the door, and points wait for delivery anyway). */
const PAID_STATUSES = ['paid', 'partially_refunded']

/** How the store counts an order's points base (v2 settings; v1 defaults reproduce v1). */
export type PointsBaseOptions = {
  includeShipping?: boolean
  includeTaxes?: boolean
  excludeTags?: readonly string[]
  /** Only refunds made by then: the order as it stood when its points were credited. */
  refundsBy?: Date | null | undefined
  /** Leaves this refund out: the order as it stood just before it. */
  exceptRefundId?: string | undefined
}

/**
 * What an order earns points on, and whether it earns at all. The base is what the shopper paid
 * for goods: line totals (gift cards and lines whose product has an excluded tag left out) less
 * their share of the discount and any payment-method discount, less store credit spent on it
 * (no points on points), less refunds. Shipping counts only with `includeShipping`; GST is
 * taken out without `includeTaxes`. A COD fee earns nothing. `earns` is false for a test,
 * imported, draft, cancelled, returned or unpaid order, or one with no customer.
 */
export async function orderPointsBase(
  ctx: StoreContext,
  orderId: string,
  opts: PointsBaseOptions = {},
): Promise<{
  basePaise: number
  earns: boolean
  number: number
  customerId: string | null
  placedAt: Date
} | null> {
  const [o] = await ctx.tx
    .select({
      number: order.number,
      customerId: order.customerId,
      status: order.status,
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      paymentMethod: order.paymentMethod,
      isTest: order.isTest,
      importedFrom: order.importedFrom,
      discountPaise: order.discountPaise,
      paymentAdjustmentPaise: order.paymentAdjustmentPaise,
      shippingPaise: order.shippingPaise,
      taxPaise: order.taxPaise,
      placedAt: order.placedAt,
      totalPaise: order.totalPaise,
      carriedOverPaise: order.carriedOverPaise,
    })
    .from(order)
    .where(eq(order.id, orderId))
  if (!o) return null
  const excluded = [...(opts.excludeTags ?? [])]
  const excludedLine = excluded.length
    ? sql`coalesce(${product.tags}, '{}') && array[${sql.join(
        excluded.map((t) => sql`${t}`),
        sql`, `,
      )}]::text[]`
    : sql`false`
  const [lines] = await ctx.tx
    .select({
      goods: sql<number>`coalesce(sum(${orderLine.quantity} * ${orderLine.unitPricePaise}) filter (where not ${orderLine.giftCard}), 0)::int`,
      eligible: sql<number>`coalesce(sum(${orderLine.quantity} * ${orderLine.unitPricePaise}) filter (where not ${orderLine.giftCard} and not (${excludedLine})), 0)::int`,
    })
    .from(orderLine)
    .leftJoin(variant, eq(variant.id, orderLine.variantId))
    .leftJoin(product, eq(product.id, variant.productId))
    .where(eq(orderLine.orderId, orderId))
  const [credit] = await ctx.tx
    .select({ paise: sql<number>`coalesce(sum(${payment.amountPaise}), 0)::int` })
    .from(payment)
    .where(
      and(
        eq(payment.orderId, orderId),
        eq(payment.provider, STORE_CREDIT_PROVIDER),
        eq(payment.status, 'captured'),
      ),
    )
  const [back] = await ctx.tx
    .select({ paise: sql<number>`coalesce(sum(${refund.amountPaise}), 0)::int` })
    .from(refund)
    .innerJoin(payment, eq(payment.id, refund.paymentId))
    .where(
      and(
        eq(refund.orderId, orderId),
        inArray(refund.status, ['processed', 'manual']),
        // A second or late capture sent back was never part of what the goods cost.
        eq(payment.refundNeeded, false),
        opts.refundsBy ? lte(refund.createdAt, opts.refundsBy) : undefined,
        opts.exceptRefundId ? ne(refund.id, opts.exceptRefundId) : undefined,
      ),
    )
  const allGoods = lines?.goods ?? 0
  const eligible = lines?.eligible ?? 0
  const share = allGoods > 0 ? eligible / allGoods : 0
  const off = o.discountPaise + Math.max(0, -o.paymentAdjustmentPaise)
  let goods = eligible - Math.round(off * share)
  if (opts.includeShipping) goods += o.shippingPaise
  if (opts.includeTaxes === false) goods -= Math.round(o.taxPaise * share)
  const basePaise = Math.max(0, goods - (credit?.paise ?? 0) - (back?.paise ?? 0))
  const paid = o.paymentMethod === 'cod' || PAID_STATUSES.includes(o.paymentStatus)
  const earns =
    Boolean(o.customerId) &&
    !o.isTest &&
    !o.importedFrom &&
    o.status !== 'cancelled' &&
    o.status !== 'draft' &&
    (o.fulfillmentStatus !== 'returned' || (await swappedNotReturned(ctx, orderId))) &&
    // A replacement that brought no new money is not one more order: no bonus for it either.
    countsAsNewOrder(o) &&
    paid
  return { basePaise, earns, number: o.number, customerId: o.customerId, placedAt: o.placedAt }
}
