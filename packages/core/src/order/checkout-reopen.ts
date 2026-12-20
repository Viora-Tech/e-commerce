/** SOURCE OF TRUTH: another way to pay on the same checkout — WHAT: an order (or checkout draft) whose gateway refused the store's API keys, or whose payment the shopper came back from unpaid (`payments/return-unpaid.ts`), is found from its cart, emptied and placed again on the same row with the way to pay the shopper picks next / WHY: a broken gateway used to leave the shopper a "Retry payment" that failed again, and every new try with another email became another unpaid order (Waimers #2447–#2453), and a shopper Snapmint turned away was sent round in a circle (owner, 20 Dec 2026) */
import { cart, order, orderLine, payment } from '@commerce/db'
import { isKeysRefusedError } from '@commerce/payments'
import { desc, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { type ReturnedWhy, returnedWhy } from '../payments/returned-unpaid'
import { SPLIT_TENDER_PROVIDERS } from '../payments/split-tender'
import {
  cancelOpenAttempts,
  clearDraftForRetry,
  isOpenCheckoutDraft,
  releaseOrderDiscountUses,
} from './checkout-draft'
import { deleteFulfillmentOrders, releaseFulfillmentOrders } from './fulfillment-orders'
import type { RewriteTarget } from './place-order-types'

/** Timeline note when the shopper paid another way after the gateway refused the store's keys. */
export const PAID_ANOTHER_WAY_NOTE = (method: string) =>
  `Online payment was unavailable (the payment gateway rejected the store's API keys), so the shopper checked out again with ${method}.`

/** Timeline note when the shopper came back from a gateway unpaid and checked out again. */
export const PAID_AFTER_RETURN_NOTE = (method: string) =>
  `The first payment did not go through, so the shopper checked out again with ${method}.`

type CheckoutOrder = Pick<
  typeof order.$inferSelect,
  'cartId' | 'status' | 'draftSource' | 'draftExpiredAt' | 'checkoutPaidAt' | 'fulfillmentStatus'
>
type CheckoutPayment = Pick<
  typeof payment.$inferSelect,
  'provider' | 'status' | 'purpose' | 'error'
>

/** Collected by the courier, or paid to the shop's own account: no gateway to come back from. */
const OFFLINE: readonly string[] = ['cod', 'manual']
const UNPAID: readonly string[] = ['created', 'pending', 'failed', 'cancelled']

/**
 * The latest checkout attempt of an order the shopper may check out again: a cart's order, still
 * open (or an open checkout draft), nothing paid or held on it, sent to a gateway, and no gift
 * card or store credit on it (those are left to the order page). `pays` newest first. Pure.
 */
export function unpaidCheckoutAttempt<P extends CheckoutPayment>(
  o: CheckoutOrder,
  pays: readonly P[],
): P | null {
  if (!o.cartId || o.checkoutPaidAt || o.fulfillmentStatus !== 'unfulfilled') return null
  if (o.status !== 'open' && !isOpenCheckoutDraft(o)) return null
  if (pays.some((p) => (SPLIT_TENDER_PROVIDERS as readonly string[]).includes(p.provider))) {
    return null
  }
  if (pays.some((p) => !UNPAID.includes(p.status))) return null
  const latest = pays.find((p) => p.purpose === 'order')
  return latest && !OFFLINE.includes(latest.provider) ? latest : null
}

/**
 * The cart's order that waits for another way to pay: an unpaid checkout
 * (`unpaidCheckoutAttempt`) whose latest attempt was refused for the store's keys, or that the
 * shopper came back from unpaid. Never an attempt still out with the gateway: a second press of
 * Pay gets the first order back. The order row is locked. Null otherwise.
 */
export async function orderAwaitingAnotherMethod(
  ctx: StoreContext,
  where: { cartId: string } | { orderId: string },
): Promise<RewriteTarget | null> {
  const [o] = await ctx.tx
    .select()
    .from(order)
    .where('cartId' in where ? eq(order.cartId, where.cartId) : eq(order.id, where.orderId))
    .for('update')
  if (!o) return null
  const pays = await ctx.tx
    .select({
      provider: payment.provider,
      status: payment.status,
      purpose: payment.purpose,
      error: payment.error,
    })
    .from(payment)
    .where(eq(payment.orderId, o.id))
    .orderBy(desc(payment.attempt), desc(payment.id))
  const latest = unpaidCheckoutAttempt(o, pays)
  if (latest?.status !== 'failed' && latest?.status !== 'cancelled') return null
  const why = returnedWhy(latest.error)
  if (!why && !(latest.status === 'failed' && isKeysRefusedError(latest.error))) return null
  return {
    id: o.id,
    number: o.number,
    draftNumber: o.draftNumber,
    wasDraft: o.status === 'draft',
    failedProvider: latest.provider,
    why,
  }
}

/**
 * Empty the order for the checkout to write again: its stock hold, parcels, discount uses,
 * lines and unanswered attempts go; the row, its id and its number (or #D number) stay, and the
 * cart opens again for the checkout's own steps (which convert it back). Runs in the checkout's
 * transaction: a refusal later puts everything back.
 */
export async function clearOrderForAnotherMethod(
  ctx: StoreContext,
  target: RewriteTarget,
  cartId: string,
): Promise<void> {
  if (target.wasDraft) {
    await clearDraftForRetry(ctx, target.id)
  } else {
    await releaseFulfillmentOrders(ctx, target.id)
    await deleteFulfillmentOrders(ctx.tx, target.id)
    await releaseOrderDiscountUses(ctx, target.id)
    await cancelOpenAttempts(ctx, target.id, 'Replaced: the shopper chose another way to pay')
    await ctx.tx.delete(orderLine).where(eq(orderLine.orderId, target.id))
  }
  await ctx.tx.update(cart).set({ status: 'open' }).where(eq(cart.id, cartId))
}

/**
 * The payment the cart's checkout waits to replace (the checkout page may open it and says what
 * happened): the gateway, and why, null when it refused the store's keys. Null: nothing waits.
 */
export async function cartAwaitsAnotherMethod(
  ctx: StoreContext,
  cartId: string,
): Promise<{ provider: string; why: ReturnedWhy | null } | null> {
  const target = await orderAwaitingAnotherMethod(ctx, { cartId })
  return target ? { provider: target.failedProvider, why: target.why } : null
}
