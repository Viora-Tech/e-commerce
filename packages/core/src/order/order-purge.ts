/** SOURCE OF TRUTH: purgeOrderRows — WHAT: removes or unlinks every row that points at the given orders (lines, payments, refunds, shipments, parcels, notes, notifications, returns, discount uses, unnumbered GST documents, outbox events, attribution events), leaving only the order rows themselves / WHY: shared by "Delete test orders" and "Delete order" (12 Dec 2026) so both clear the same tables; a new table pointing at `order` is added here once / WHERE: test-orders.ts, delete-order.ts */
import {
  automationRun,
  cartUpsellEvent,
  courierSavedOrder,
  discount,
  discountUsage,
  giftCard,
  giftCardTransaction,
  inboxConversation,
  marketingAutomationRun,
  notification,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  refund,
  returnRequest,
  returnRequestLine,
  rolloutAbEvent,
  shipment,
} from '@commerce/db'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { releaseExchangeHold } from '../returns/exchange-hold'
import { deleteFulfillmentOrders } from './fulfillment-orders'
import { clearReplacementLinks } from './replacement-links'

/**
 * How many uses each discount gets back when its usage rows go: one per row,
 * grouped by discount, so a code used on three deleted orders is released three times.
 */
export function discountReleases(usages: readonly { discountId: string }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const u of usages) out.set(u.discountId, (out.get(u.discountId) ?? 0) + 1)
  return out
}

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )

/**
 * Clears what hangs off `ids` (orders of this store the caller has locked), so the order rows
 * can be deleted next. Deleted: returns and their lines, discount uses (a use still counted is
 * given back to the code), GST documents WITHOUT a number (queue drafts, packing slips,
 * confirmations; numbered ones must stay and the caller refuses before this), parcels,
 * shipments, refunds, payments, notifications, notes, lines, the order's outbox events and its
 * cart upsell / rollout A/B events, and its replacement link. Unlinked and kept (history and balances): gift card ledger
 * rows and cards, marketing and automation runs, inbox conversation attribution. Tables whose
 * foreign key cascades (courier orders, shared-box links, draft seen, experiment events,
 * affiliate commissions, review requests) or sets null (store credit and loyalty entries,
 * reviews, pixel events, exchange links) are left to the database. Stock is never touched.
 */
export async function purgeOrderRows(ctx: StoreContext, ids: readonly string[]): Promise<void> {
  const { tx, storeId } = ctx
  if (ids.length === 0) return
  const orderIds = [...ids]

  // Orders a courier saved for it and never booked: no foreign key takes them along.
  await tx
    .delete(courierSavedOrder)
    .where(
      and(eq(courierSavedOrder.storeId, storeId), inArray(courierSavedOrder.orderId, orderIds)),
    )

  // "Mark as replacement": the order left behind is an ordinary order again.
  await clearReplacementLinks(ctx, orderIds)

  const paymentIds = (
    await tx
      .select({ id: payment.id })
      .from(payment)
      .where(and(eq(payment.storeId, storeId), inArray(payment.orderId, orderIds)))
  ).map((p) => p.id)

  // Returns and their lines.
  const returns = await tx
    .select({ id: returnRequest.id, heldStock: returnRequest.heldStock })
    .from(returnRequest)
    .where(and(eq(returnRequest.storeId, storeId), inArray(returnRequest.orderId, orderIds)))
  const returnIds = returns.map((r) => r.id)
  if (returnIds.length) {
    // An exchange may be keeping its new item off sale.
    for (const r of returns) await releaseExchangeHold(ctx, r)
    await tx
      .delete(returnRequestLine)
      .where(
        and(
          eq(returnRequestLine.storeId, storeId),
          inArray(returnRequestLine.returnRequestId, returnIds),
        ),
      )
    await tx
      .delete(returnRequest)
      .where(and(eq(returnRequest.storeId, storeId), inArray(returnRequest.id, returnIds)))
  }

  // Gift card ledger rows stay (balances are history); they lose the order and payment link.
  await tx
    .update(giftCardTransaction)
    .set({ orderId: null, paymentId: null })
    .where(
      and(
        eq(giftCardTransaction.storeId, storeId),
        paymentIds.length
          ? or(
              inArray(giftCardTransaction.orderId, orderIds),
              inArray(giftCardTransaction.paymentId, paymentIds),
            )
          : inArray(giftCardTransaction.orderId, orderIds),
      ),
    )
  await tx
    .update(giftCard)
    .set({ orderId: null, orderLineId: null })
    .where(and(eq(giftCard.storeId, storeId), inArray(giftCard.orderId, orderIds)))

  await tx
    .update(marketingAutomationRun)
    .set({ orderId: null })
    .where(
      and(
        eq(marketingAutomationRun.storeId, storeId),
        inArray(marketingAutomationRun.orderId, orderIds),
      ),
    )
  await tx
    .update(marketingAutomationRun)
    .set({ convertedOrderId: null })
    .where(
      and(
        eq(marketingAutomationRun.storeId, storeId),
        inArray(marketingAutomationRun.convertedOrderId, orderIds),
      ),
    )
  // Plain uuid columns (no foreign key): unlinked so nothing names a missing order.
  await tx
    .update(automationRun)
    .set({ orderId: null })
    .where(and(eq(automationRun.storeId, storeId), inArray(automationRun.orderId, orderIds)))
  await tx
    .update(automationRun)
    .set({ convertedOrderId: null })
    .where(
      and(eq(automationRun.storeId, storeId), inArray(automationRun.convertedOrderId, orderIds)),
    )
  await tx
    .update(inboxConversation)
    .set({ attributedOrderId: null })
    .where(
      and(
        eq(inboxConversation.storeId, storeId),
        inArray(inboxConversation.attributedOrderId, orderIds),
      ),
    )
  await tx
    .delete(cartUpsellEvent)
    .where(and(eq(cartUpsellEvent.storeId, storeId), inArray(cartUpsellEvent.orderId, orderIds)))
  await tx
    .delete(rolloutAbEvent)
    .where(and(eq(rolloutAbEvent.storeId, storeId), inArray(rolloutAbEvent.orderId, orderIds)))
  await tx
    .delete(outboxEvent)
    .where(
      and(
        eq(outboxEvent.storeId, storeId),
        sql`${outboxEvent.payload}->>'orderId' in (${idList(orderIds)})`,
      ),
    )

  // A discount used on the order gets that use back: only uses still counted (a cancel already
  // gave back a live order's, and a draft's noted use never counted).
  const usages = await tx
    .select({ discountId: discountUsage.discountId })
    .from(discountUsage)
    .where(
      and(
        eq(discountUsage.storeId, storeId),
        inArray(discountUsage.orderId, orderIds),
        eq(discountUsage.counted, true),
      ),
    )
  for (const [discountId, n] of discountReleases(usages)) {
    await tx
      .update(discount)
      .set({ usedCount: sql`greatest(${discount.usedCount} - ${n}, 0)` })
      .where(and(eq(discount.storeId, storeId), eq(discount.id, discountId)))
  }
  await tx
    .delete(discountUsage)
    .where(and(eq(discountUsage.storeId, storeId), inArray(discountUsage.orderId, orderIds)))

  // GST documents without a number (an app's table, same database); numbered ones are kept.
  await tx.execute(
    sql`delete from invoice where store_id = ${storeId} and number is null and order_id in (${idList(orderIds)})`,
  )

  for (const id of orderIds) await deleteFulfillmentOrders(tx, id)
  await tx
    .delete(shipment)
    .where(and(eq(shipment.storeId, storeId), inArray(shipment.orderId, orderIds)))
  await tx.delete(refund).where(and(eq(refund.storeId, storeId), inArray(refund.orderId, orderIds)))
  await tx
    .delete(payment)
    .where(and(eq(payment.storeId, storeId), inArray(payment.orderId, orderIds)))
  await tx
    .delete(notification)
    .where(and(eq(notification.storeId, storeId), inArray(notification.orderId, orderIds)))
  await tx
    .delete(orderNote)
    .where(and(eq(orderNote.storeId, storeId), inArray(orderNote.orderId, orderIds)))
  await tx
    .delete(orderLine)
    .where(and(eq(orderLine.storeId, storeId), inArray(orderLine.orderId, orderIds)))
}
