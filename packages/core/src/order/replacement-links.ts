/** SOURCE OF TRUTH: replacementFamily, replacementBefore, replacementAfter, refreshCarriedOver,
 *   clearReplacementLinks
 * WHAT:  Reads which order replaces which, and keeps `order.carried_over_paise` in step.
 *        A link is either saved ("Mark as replacement") or known from a return settled with an
 *        exchange (`return_request.exchange_order_id`); only a saved one changes any figure.
 *        CARRIED_OVER, whole paise: min(credit spent, old money)
 *          credit spent = store credit the new order is paid with (less what went back to the
 *                         balance), less store credit refunded on the old order: that refund
 *                         already took the old sale down, so the new order counts in full
 *          old money    = what the old order still keeps (order/profit.ts keptPaise)
 * WHY:   Split from replacement.ts so recompute.ts and order-purge.ts can use it without the
 *        whole service.
 * WHERE: order/replacement.ts, recompute.ts, order-purge.ts.
 */
import { order, orderReplacement, payment, refund, returnRequest } from '@commerce/db'
import { and, desc, eq, inArray, isNotNull, ne, notInArray, or, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { paymentMethodKey } from '../payments/manual-collection'
import { STORE_CREDIT_PROVIDER } from '../payments/split-tender'
import { keptPaise } from './profit'
import { profitFacts } from './profit-service'

/** Longest chain read (a replacement of a replacement…); real ones are two or three orders. */
const FAMILY_MAX = 20

/** One "new order replaces old order" pair. */
export type ReplacementLink = {
  /** `saved`: marked by staff; `return`: an exchange made from a return, nothing saved yet. */
  source: 'saved' | 'return'
  orderId: string
  replacesOrderId: string
  reason: string | null
  supplierCreditPaise: number | null
  itemState: 'waiting' | 'received' | 'not_returning'
  itemReceivedOn: string | null
}

const savedColumns = {
  orderId: orderReplacement.orderId,
  replacesOrderId: orderReplacement.replacesOrderId,
  reason: orderReplacement.reason,
  supplierCreditPaise: orderReplacement.supplierCreditPaise,
  itemState: orderReplacement.itemState,
  itemReceivedOn: orderReplacement.itemReceivedOn,
}

/** The exchange a return made, once it is a real order (not a draft, not cancelled). */
async function exchangeLink(
  ctx: StoreContext,
  side: 'new' | 'old',
  orderId: string,
): Promise<ReplacementLink | null> {
  const [r] = await ctx.tx
    .select({
      orderId: order.id,
      replacesOrderId: returnRequest.orderId,
      receivedOn: sql<string | null>`to_char(${returnRequest.receivedAt}, 'YYYY-MM-DD')`,
    })
    .from(returnRequest)
    .innerJoin(order, eq(order.id, returnRequest.exchangeOrderId))
    .where(
      and(
        eq(side === 'new' ? returnRequest.exchangeOrderId : returnRequest.orderId, orderId),
        isNotNull(returnRequest.exchangeOrderId),
        notInArray(order.status, ['draft', 'cancelled']),
        ne(returnRequest.orderId, returnRequest.exchangeOrderId),
      ),
    )
    .orderBy(desc(returnRequest.createdAt))
    .limit(1)
  if (!r) return null
  return {
    source: 'return',
    orderId: r.orderId,
    replacesOrderId: r.replacesOrderId,
    reason: null,
    supplierCreditPaise: null,
    itemState: r.receivedOn ? 'received' : 'waiting',
    itemReceivedOn: r.receivedOn,
  }
}

/** The order this one replaces. */
export async function replacementBefore(
  ctx: StoreContext,
  orderId: string,
): Promise<ReplacementLink | null> {
  const [row] = await ctx.tx
    .select(savedColumns)
    .from(orderReplacement)
    .where(eq(orderReplacement.orderId, orderId))
  return row ? { source: 'saved', ...row } : exchangeLink(ctx, 'new', orderId)
}

/** The order that replaced this one. */
export async function replacementAfter(
  ctx: StoreContext,
  orderId: string,
): Promise<ReplacementLink | null> {
  const [row] = await ctx.tx
    .select(savedColumns)
    .from(orderReplacement)
    .where(eq(orderReplacement.replacesOrderId, orderId))
  if (row) return { source: 'saved', ...row }
  const made = await exchangeLink(ctx, 'old', orderId)
  if (!made) return null
  // The exchange order may have been marked as replacing another order since: that one wins.
  const other = await replacementBefore(ctx, made.orderId)
  return other?.replacesOrderId === orderId ? made : null
}

/** The old item came back after its replacement went out: the saved link says so from today. */
export async function markOldItemBack(ctx: StoreContext, newOrderId: string): Promise<void> {
  await ctx.tx
    .update(orderReplacement)
    .set({ itemState: 'received', itemReceivedOn: sql`current_date`, updatedAt: new Date() })
    .where(and(eq(orderReplacement.orderId, newOrderId), eq(orderReplacement.itemState, 'waiting')))
}

/** Every link this order is part of, oldest first: usually one, more for a chain. */
export async function replacementFamily(
  ctx: StoreContext,
  orderId: string,
): Promise<ReplacementLink[]> {
  const seen = new Set([orderId])
  const links: ReplacementLink[] = []
  for (let at = orderId; links.length < FAMILY_MAX; ) {
    const link = await replacementBefore(ctx, at)
    if (!link || seen.has(link.replacesOrderId)) break
    links.unshift(link)
    at = link.replacesOrderId
    seen.add(at)
  }
  for (let at = orderId; links.length < FAMILY_MAX; ) {
    const link = await replacementAfter(ctx, at)
    if (!link || seen.has(link.orderId)) break
    links.push(link)
    at = link.orderId
    seen.add(at)
  }
  return links
}

/** CARRIED_OVER for one saved link. */
async function carriedOver(
  ctx: StoreContext,
  link: { orderId: string; replacesOrderId: string },
): Promise<number> {
  const payments = await ctx.tx
    .select({
      id: payment.id,
      provider: payment.provider,
      checkoutSession: payment.checkoutSession,
      amountPaise: payment.amountPaise,
    })
    .from(payment)
    .where(
      and(
        eq(payment.orderId, link.orderId),
        inArray(payment.status, ['pending', 'captured', 'refunded']),
      ),
    )
  // Spent at checkout, or taken by staff with "Collect payment → Store credit".
  const paid = payments.filter((p) => paymentMethodKey(p) === STORE_CREDIT_PROVIDER)
  const spent = paid.reduce((n, p) => n + p.amountPaise, 0)
  if (spent <= 0) return 0
  const live = ne(refund.status, 'failed')
  const total = sql<number>`coalesce(sum(${refund.amountPaise}), 0)::int`
  const [[back], [given], [old]] = await Promise.all([
    ctx.tx
      .select({ paise: total })
      .from(refund)
      .where(
        and(
          inArray(
            refund.paymentId,
            paid.map((p) => p.id),
          ),
          live,
        ),
      ),
    ctx.tx
      .select({ paise: total })
      .from(refund)
      .where(
        and(
          eq(refund.orderId, link.replacesOrderId),
          eq(refund.method, STORE_CREDIT_PROVIDER),
          live,
        ),
      ),
    profitFacts(ctx.tx, [link.replacesOrderId]),
  ])
  const fromOld = Math.max(0, spent - (back?.paise ?? 0) - (given?.paise ?? 0))
  return Math.min(fromOld, old ? keptPaise(old) : 0)
}

/**
 * Works out `order.carried_over_paise` again for every saved link this order is on either side
 * of. Called after anything that moves money on it (recompute.ts) and after a link changes.
 */
export async function refreshCarriedOver(ctx: StoreContext, orderId: string): Promise<void> {
  const links = await ctx.tx
    .select({
      orderId: orderReplacement.orderId,
      replacesOrderId: orderReplacement.replacesOrderId,
    })
    .from(orderReplacement)
    .where(or(eq(orderReplacement.orderId, orderId), eq(orderReplacement.replacesOrderId, orderId)))
  for (const link of links) {
    const carriedOverPaise = await carriedOver(ctx, link)
    await ctx.tx
      .update(order)
      .set({ carriedOverPaise })
      .where(
        and(
          eq(order.id, link.orderId),
          sql`${order.carriedOverPaise} is distinct from ${carriedOverPaise}`,
        ),
      )
  }
}

/**
 * Removes the saved links that name any of these orders, on either side, and makes each
 * replacement an ordinary order again. Nothing else about the orders changes.
 */
export async function clearReplacementLinks(
  ctx: StoreContext,
  orderIds: readonly string[],
): Promise<{ orderId: string; replacesOrderId: string }[]> {
  if (orderIds.length === 0) return []
  const ids = [...orderIds]
  const gone = await ctx.tx
    .delete(orderReplacement)
    .where(
      and(
        eq(orderReplacement.storeId, ctx.storeId),
        or(inArray(orderReplacement.orderId, ids), inArray(orderReplacement.replacesOrderId, ids)),
      ),
    )
    .returning({
      orderId: orderReplacement.orderId,
      replacesOrderId: orderReplacement.replacesOrderId,
    })
  if (gone.length) {
    await ctx.tx
      .update(order)
      .set({ carriedOverPaise: null })
      .where(
        inArray(
          order.id,
          gone.map((g) => g.orderId),
        ),
      )
  }
  return gone
}
