import 'server-only'

import { getCustomerOrder, type StoreContext } from '@commerce/core'
import { order } from '@commerce/db'
import { and, eq, ne } from 'drizzle-orm'
import { headers } from 'next/headers'
import { clientIp, rateLimited } from './rate-limit'

/**
 * Who is asking for a return, exchange or claim: the signed-in shopper, the browser holding the
 * "Return or claim" cookie for one order, or both. Never an id the form sent.
 */
export type AftercareOwner = { customerId: string | null; orderId: string | null }

/** The order the request is about, with the customer it belongs to. */
export type OwnedOrder = { id: string; number: number; customerId: string | null }

/** The order numbered `number`, if this owner may act on it; null otherwise. */
export async function ownedOrder(
  ctx: StoreContext,
  owner: AftercareOwner,
  number: number,
): Promise<OwnedOrder | null> {
  if (!Number.isInteger(number) || number < 1) return null
  if (owner.orderId) {
    const [o] = await ctx.tx
      .select({ id: order.id, number: order.number, customerId: order.customerId })
      .from(order)
      .where(and(eq(order.id, owner.orderId), eq(order.number, number), ne(order.status, 'draft')))
    if (o) return o
  }
  if (owner.customerId) {
    const found = await getCustomerOrder(ctx, owner.customerId, number)
    if (found) return { id: found.id, number: found.number, customerId: owner.customerId }
  }
  return null
}

/** The rate-limit key of an owner: the shopper, else the one order. */
export const ownerKey = (owner: AftercareOwner): string =>
  owner.customerId ?? `order:${owner.orderId ?? '-'}`

const REQUEST_RULE = { limit: 10, windowMs: 10 * 60 * 1000 }

/** Return, exchange and claim forms share one allowance per shopper (or order) and per IP. */
export async function tooManyRequests(owner: AftercareOwner): Promise<boolean> {
  const ip = clientIp(await headers())
  const [byOwner, byIp] = await Promise.all([
    rateLimited('return-request:customer', ownerKey(owner), REQUEST_RULE),
    rateLimited('return-request:ip', ip, REQUEST_RULE),
  ])
  return !byOwner.ok || !byIp.ok
}
