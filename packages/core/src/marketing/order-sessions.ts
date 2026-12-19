/** SOURCE OF TRUTH: order page sessions — WHAT: how many storefront sessions led to an order, over how many days, and where the first came from / WHY: the Conversion card reads it from one place */
import { marketingSession, order } from '@commerce/db'
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

const DAY_MS = 24 * 60 * 60 * 1000

/** The order page's Sessions and First session rows (Conversion card). */
export type OrderSessions = {
  /** Storefront sessions of the order's visitor up to the moment it was placed. */
  sessions: number
  /** Calendar span from the first of them to the order, at least 1. */
  days: number
  /** Where the first of them came from. */
  first: { channel: string; source: string | null; referrer: string | null }
}

/**
 * How the shopper found their way to this order: their `marketing_session` rows (by the
 * anonymous visitor id the cart carried) up to the order. Null when the order has no visitor
 * id (placed before 29 Nov 2026, or without analytics consent) or no session was recorded.
 */
export async function orderSessions(
  ctx: StoreContext,
  orderId: string,
): Promise<OrderSessions | null> {
  const [o] = await ctx.tx
    .select({ visitorId: order.visitorId, placedAt: order.placedAt })
    .from(order)
    .where(and(eq(order.storeId, ctx.storeId), eq(order.id, orderId)))
  if (!o?.visitorId) return null
  const mine = and(
    eq(marketingSession.storeId, ctx.storeId),
    eq(marketingSession.visitorId, o.visitorId),
    lte(marketingSession.startedAt, o.placedAt),
  )
  const [counted] = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(marketingSession)
    .where(mine)
  const [first] = await ctx.tx
    .select({
      channel: marketingSession.channel,
      source: marketingSession.source,
      referrer: marketingSession.referrer,
      startedAt: marketingSession.startedAt,
    })
    .from(marketingSession)
    .where(mine)
    .orderBy(asc(marketingSession.startedAt))
    .limit(1)
  if (!first || !counted?.n) return null
  return {
    sessions: counted.n,
    days: Math.max(1, Math.ceil((o.placedAt.getTime() - first.startedAt.getTime()) / DAY_MS)),
    first: { channel: first.channel, source: first.source, referrer: first.referrer },
  }
}
