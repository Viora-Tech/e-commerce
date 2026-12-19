/** SOURCE OF TRUTH: what a shopper sees of their exchanges and warranty claims — WHAT: every exchange and claim on one order with its steps, the swap, the offer to answer, the fee and the parcels / WHY: the staff view also holds the test note, the claim to the brand, costs and GST facts; a separate view with only the shopper's fields means none of those can reach the storefront by accident */
import { returnRequest, variant } from '@commerce/db'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { swapLines } from './exchange'
import { aftercareTimeline, feeDue, returnLabel } from './policy'
import { liveNewOrder } from './replacement-order'
import { warrantyState } from './warranty'

/** One exchange or claim for its customer. Nothing staff-only is on it. */
export type ShopperRequest = Awaited<ReturnType<typeof viewOf>>

/** Exchanges and warranty claims on an order, newest first. The caller checks whose order it is. */
export async function shopperRequests(
  ctx: StoreContext,
  orderId: string,
): Promise<ShopperRequest[]> {
  const rows = await ctx.tx
    .select()
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequest.orderId, orderId),
        inArray(returnRequest.kind, ['exchange', 'warranty']),
      ),
    )
    .orderBy(desc(returnRequest.requestedAt))
  return Promise.all(rows.map((r) => viewOf(ctx, r)))
}

async function viewOf(ctx: StoreContext, r: typeof returnRequest.$inferSelect) {
  const kind = r.kind === 'warranty' ? ('warranty' as const) : ('exchange' as const)
  const [lines, newOrder, warranty] = await Promise.all([
    swapLines(ctx, r.id),
    liveNewOrder(ctx, r),
    kind === 'warranty' ? warrantyState(ctx, r.orderId) : null,
  ])
  const line = lines[0]
  const cover = warranty?.lines.find((l) => l.id === line?.orderLineId)
  const { offer } = r
  const [offered] = offer?.variantId
    ? await ctx.tx
        .select({ title: variant.title })
        .from(variant)
        .where(eq(variant.id, offer.variantId))
    : []
  return {
    id: r.id,
    number: r.number,
    label: returnLabel(r.number),
    kind,
    status: r.status,
    resolution: r.resolution,
    requestedAt: r.requestedAt,
    steps: aftercareTimeline({
      ...r,
      kind,
      offer: offer && {
        answer: offer.answer,
        answeredAt: offer.answeredAt ? new Date(offer.answeredAt) : null,
      },
      newItemSentAt: newOrder?.sentAt ?? null,
    }),
    item: line && {
      orderLineId: line.orderLineId,
      title: line.title,
      from: line.from,
      wanted: line.wanted,
      quantity: line.quantity,
    },
    /** Waits for the customer's yes or no. */
    offer:
      offer && r.status === 'requested' && !offer.answer
        ? { choice: offer.choice, variant: offered?.title ?? null, expectedOn: offer.expectedOn }
        : null,
    /** The shop's own words for a "no"; shown on declined requests only. */
    declined: r.status === 'rejected' ? r.decisionNote : null,
    reason: r.reason,
    serialNumber: r.serialNumber,
    testResult: r.testResult,
    warrantyUntil: cover?.endsAt ?? null,
    heldUntil: r.heldStock?.length ? r.heldUntil : null,
    feePaise: r.feePaise ?? 0,
    feeDue: feeDue(r) && r.status !== 'cancelled' && r.status !== 'rejected',
    refundAmountPaise: r.refundAmountPaise,
    pickup: { method: r.pickupMethod, waybill: r.pickupWaybill },
    sentBack: r.sentBackAt ? { courier: r.sentBackCourier, waybill: r.sentBackWaybill } : null,
    newOrder: newOrder && { number: newOrder.number, sentAt: newOrder.sentAt },
  }
}
