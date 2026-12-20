/** SOURCE OF TRUTH: leaveUnpaidPayment — WHAT: a shopper back from a gateway without paying: the gateway is asked, and an unpaid try is marked so checkout opens again on the same order / WHY: "Complete your payment" only led back to the lender that had turned them away (owner, 20 Dec 2026) */
import { type Db, order, payment, withStore } from '@commerce/db'
import { isKeysRefusedError, type PaymentProvider } from '@commerce/payments'
import { desc, eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { unpaidCheckoutAttempt } from '../order/checkout-reopen'
import { recomputeOrderStatuses } from '../order/recompute'
import { type PaymentAttempt, sessionOf } from './attempts'
import { applyPaymentStatus } from './confirm'
import { type ReturnedWhy, returnedError, returnedWhy, whyFromWords } from './returned-unpaid'
import { isSplitTender } from './split-tender'

export type LeftPayment =
  /** The gateway has the money after all: it is recorded on the order. */
  | { kind: 'paid'; becameCaptured: boolean }
  /** Checkout may open this cart again. */
  | { kind: 'reopen'; cartId: string }
  /** Nothing changed: a gateway could not be asked, or the order cannot be checked out again. */
  | { kind: 'stay' }

const STAY: LeftPayment = { kind: 'stay' }

type Truth = Awaited<ReturnType<PaymentProvider['fetchStatus']>>

/** The order and its payments (gift card and store credit ones too), newest first; the row locked when asked. */
async function readCheckout(ctx: StoreContext, orderId: string, lock = false) {
  const query = ctx.tx.select().from(order).where(eq(order.id, orderId))
  const [o] = lock ? await query.for('update') : await query
  if (!o) return null
  const attempts = await ctx.tx
    .select()
    .from(payment)
    .where(eq(payment.orderId, orderId))
    .orderBy(desc(payment.attempt), desc(payment.id))
  return { o, attempts }
}

/** What to tell the shopper about the latest try, from the gateway's answer and its own words. */
function whyUnpaid(latest: PaymentAttempt, truth: Truth | undefined): ReturnedWhy {
  if (latest.status === 'failed' || truth?.status === 'failed') return whyFromWords(latest.error)
  // Paid in our own page's window, and the gateway knows of a try it has not settled (a UPI
  // request still open in the shopper's app): it may yet take the money.
  const settling = truth?.status === 'pending' && truth.providerPaymentId !== null
  return settling && sessionOf(latest)?.kind === 'client' ? 'checking' : 'unfinished'
}

/**
 * The shopper left a gateway's page or window unpaid. Every try on the order is asked about
 * first, outside any lock: money in or held is recorded and nothing reopens, and a gateway that
 * cannot be asked changes nothing, so no one is sent to pay again blindly. Otherwise the latest
 * try is closed and marked (`returned-unpaid.ts`) under the order's row lock, and the cart can be
 * checked out again on the same order. Money that still arrives on the marked try pays the order,
 * or is flagged to refund once another try has replaced it (`applyPaymentStatus`).
 */
export async function leaveUnpaidPayment(
  db: Db,
  storeId: string,
  orderId: string,
  providers: readonly PaymentProvider[],
): Promise<LeftPayment> {
  const before = await withStore(db, storeId, (tx) => readCheckout({ storeId, tx }, orderId))
  if (!before) return STAY
  const { attempts } = before
  const paid = attempts.some(
    (a) =>
      a.purpose === 'order' &&
      !isSplitTender(a.provider) &&
      (a.status === 'authorized' || (a.status === 'captured' && !a.refundNeeded)),
  )
  if (paid) {
    return { kind: 'paid', becameCaptured: false }
  }
  if (!unpaidCheckoutAttempt(before.o, attempts)) return STAY

  const asked = attempts.filter((a) => a.purpose === 'order' && a.checkoutSession !== null)
  const truths = new Map<string, Truth>()
  try {
    await Promise.all(
      asked.map(async (a) => {
        const provider = providers.find((p) => p.id === a.provider)
        if (!provider) throw new Error(`payment provider ${a.provider} is gone`)
        truths.set(a.id, await provider.fetchStatus(a.providerRef))
      }),
    )
  } catch {
    return STAY
  }
  for (const a of asked) {
    const truth = truths.get(a.id)
    if (truth?.status !== 'captured' && truth?.status !== 'authorized') continue
    const { status, providerPaymentId } = truth
    const applied = await withStore(db, storeId, (tx) =>
      applyPaymentStatus({ storeId, tx }, { paymentId: a.id, status, providerPaymentId }),
    )
    return { kind: 'paid', becameCaptured: applied?.becameCaptured === true }
  }

  return withStore(db, storeId, async (tx) => {
    const ctx = { storeId, tx }
    // Read again under the lock: a webhook, or a new try, may have come in while we asked.
    const now = await readCheckout(ctx, orderId, true)
    const latest = now && unpaidCheckoutAttempt(now.o, now.attempts)
    if (!now?.o.cartId || !latest) return STAY
    if (latest.id !== unpaidCheckoutAttempt(before.o, attempts)?.id) return STAY
    const reopen: LeftPayment = { kind: 'reopen', cartId: now.o.cartId }
    if (returnedWhy(latest.error) || isKeysRefusedError(latest.error)) return reopen
    const open = latest.status === 'created' || latest.status === 'pending'
    await tx
      .update(payment)
      .set({
        ...(open ? { status: 'cancelled' as const } : {}),
        error: returnedError(whyUnpaid(latest, truths.get(latest.id)), latest.error),
      })
      .where(eq(payment.id, latest.id))
    await recomputeOrderStatuses(ctx, orderId)
    return reopen
  })
}
