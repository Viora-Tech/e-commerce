/** SOURCE OF TRUTH: whether an order may wait in the GST invoice queue: `orderInStore`, `isTestOrder`, `isCancelledOrder`, `isExchangeOrder`, `soldOnlyGiftCards`, `isPreorder` and the two refusal messages / WHY: one read per rule, kept out of queue.ts (500-line cap) / WHERE: queue.ts (which re-exports them), and recording, vouchers and links through it */
import { order, orderLine, returnRequest, type StoreTx } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'

/**
 * Gift card sales are vouchers under GST: no supply of goods at issue, tax is
 * due on redemption (on the order that spends the card). Checkout keeps gift
 * cards in orders of their own, so such an order is never invoiced.
 */
export async function soldOnlyGiftCards(tx: StoreTx, orderId: string): Promise<boolean> {
  const lines = await tx
    .select({ giftCard: orderLine.giftCard })
    .from(orderLine)
    .where(eq(orderLine.orderId, orderId))
  return lines.length > 0 && lines.every((l) => l.giftCard)
}

/**
 * A test-mode order (paid on a gateway's test keys, `order.is_test`) moved no real money:
 * it never takes a GST number, never enters the queue and never appears in GST exports.
 */
export async function isTestOrder(tx: StoreTx, orderId: string): Promise<boolean> {
  const [o] = await tx.select({ isTest: order.isTest }).from(order).where(eq(order.id, orderId))
  return o?.isTest === true
}

/** True when the order exists and belongs to `storeId` (checked by column, not only by RLS). */
export async function orderInStore(
  tx: StoreTx,
  storeId: string,
  orderId: string,
): Promise<boolean> {
  const [o] = await tx
    .select({ id: order.id })
    .from(order)
    .where(and(eq(order.id, orderId), eq(order.storeId, storeId)))
  return o !== undefined
}

/** A cancelled order supplied nothing: it never waits in the queue for a tax invoice. */
export async function isCancelledOrder(tx: StoreTx, orderId: string): Promise<boolean> {
  const [o] = await tx.select({ status: order.status }).from(order).where(eq(order.id, orderId))
  return o?.status === 'cancelled'
}

/**
 * The free order that sends the new item of an exchange or a warranty claim (Orders → Returns).
 * Whether it needs a GST paper is the owner's accountant's call, so none is queued by itself;
 * staff can still add it by hand. (An exchange draft made from an ordinary return is unchanged.)
 */
export async function isExchangeOrder(tx: StoreTx, orderId: string): Promise<boolean> {
  const [r] = await tx
    .select({ id: returnRequest.id })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.exchangeOrderId, orderId),
        inArray(returnRequest.kind, ['exchange', 'warranty']),
      ),
    )
    .limit(1)
  return r !== undefined
}

export const CANCELLED_ORDER_MESSAGE =
  'This order is cancelled, so nothing was supplied and it gets no GST invoice.'

export const TEST_ORDER_MESSAGE =
  'This is a test order (paid with the payment gateway in test mode). No real money moved, so it gets no GST invoice.'

/** Orders tagged as pre-orders (tag set in settings) are invoiced at dispatch. */
export async function isPreorder(tx: StoreTx, orderId: string, tag: string): Promise<boolean> {
  const [o] = await tx.select({ tags: order.tags }).from(order).where(eq(order.id, orderId))
  return (o?.tags ?? []).some((t) => t.trim().toLowerCase() === tag)
}
