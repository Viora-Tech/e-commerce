/** SOURCE OF TRUTH: checkout drop-off — WHAT: the two checkout moments the storefront stamps on a cart (`markCheckoutOpened` when the checkout page opens, `markShippingQuoted` when it gets shipping choices for an address), and the five-step count the Abandoned checkouts page shows for the last 7 and 30 days (`checkoutFunnel`: opened, contact entered, shipping chosen, payment started, paid) / WHY: the owner sees where shoppers leave checkout, not only who left a contact (owner, 12 Dec 2026) */
import { cart, order } from '@commerce/db'
import { and, eq, gte, isNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { paymentFinished } from '../order/test-orders'
import { notTestCartContact } from './test-contact'

/** The steps, in order; each counts carts that reached it. */
export const CHECKOUT_FUNNEL_STEPS = [
  'opened',
  'contact',
  'shipping',
  'paymentStarted',
  'paid',
] as const
export type CheckoutFunnelStep = (typeof CHECKOUT_FUNNEL_STEPS)[number]
export type CheckoutFunnel = Record<CheckoutFunnelStep, number>

/**
 * The checkout page opened for this cart: the first time only, and never `updatedAt` (the
 * abandoned window is measured from it). Open carts only.
 */
export async function markCheckoutOpened(ctx: StoreContext, cartId: string, at = new Date()) {
  await ctx.tx
    .update(cart)
    .set({ checkoutOpenedAt: at })
    .where(and(eq(cart.id, cartId), isNull(cart.checkoutOpenedAt)))
}

/** Checkout got shipping choices for the shopper's address: the first time only. */
export async function markShippingQuoted(ctx: StoreContext, cartId: string, at = new Date()) {
  await ctx.tx
    .update(cart)
    .set({ shippingQuotedAt: at })
    .where(and(eq(cart.id, cartId), isNull(cart.shippingQuotedAt)))
}

/**
 * Carts whose checkout opened in the last `days` days (test contacts left out), and how many
 * of them reached each later step: a contact typed (email or phone kept on the cart), shipping
 * choices shown for an address, an order placed from the cart (payment started; drafts left
 * out), and that order's payment finished (paid, or placed by cash on delivery or a manual
 * method, as `notTestOrder` counts sales). Each step only counts carts that opened checkout,
 * so the steps never grow.
 */
export async function checkoutFunnel(
  ctx: StoreContext,
  opts: { days: number; now?: Date | undefined },
): Promise<CheckoutFunnel> {
  const now = opts.now ?? new Date()
  const since = new Date(now.getTime() - opts.days * 24 * 60 * 60 * 1000)
  const placed = ctx.tx
    .select({
      cartId: order.cartId,
      paid: sql<boolean>`bool_or(${paymentFinished})`.as('paid'),
    })
    .from(order)
    .where(and(sql`${order.cartId} is not null`, sql`${order.status} <> 'draft'`))
    .groupBy(order.cartId)
    .as('placed')
  const [row] = await ctx.tx
    .select({
      opened: sql<number>`count(*)::int`,
      contact: sql<number>`count(*) filter (where ${cart.email} is not null or ${cart.phone} is not null or ${placed.cartId} is not null)::int`,
      shipping: sql<number>`count(*) filter (where ${cart.shippingQuotedAt} is not null or ${placed.cartId} is not null)::int`,
      paymentStarted: sql<number>`count(${placed.cartId})::int`,
      paid: sql<number>`count(*) filter (where ${placed.paid})::int`,
    })
    .from(cart)
    .leftJoin(placed, eq(placed.cartId, cart.id))
    .where(and(gte(cart.checkoutOpenedAt, since), notTestCartContact))
  return {
    opened: row?.opened ?? 0,
    contact: row?.contact ?? 0,
    shipping: row?.shipping ?? 0,
    paymentStarted: row?.paymentStarted ?? 0,
    paid: row?.paid ?? 0,
  }
}
