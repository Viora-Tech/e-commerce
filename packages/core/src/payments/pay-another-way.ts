/** SOURCE OF TRUTH: payAnotherWay, canPayAnotherWay — WHAT: an order whose Snapmint EMI did not go through is paid through the store's gateway instead, on the same order / WHY: a shopper Snapmint turns away only had "Retry payment", back to the page that refused them (owner, 19 Dec 2026) */

import { type Db, order, orderNote, payment, withStore } from '@commerce/db'
import type { PaymentProvider } from '@commerce/payments'
import { and, eq, inArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { isOpenCheckoutDraft } from '../order/checkout-draft'
import { recomputeOrderStatuses } from '../order/recompute'
import { hasPaymentTriesLeft } from './attempt-cap'
import {
  attemptSnapshot,
  createPaymentAttempt,
  type PaymentAttempt,
  PaymentNotRetryable,
  paymentAttempts,
  type StartedPayment,
  startPaymentAttempt,
} from './attempts'
import { applyPaymentStatus } from './confirm'
import { OPEN_ATTEMPT_STATUSES } from './transitions'

/** Lenders that decide on their own page, so a shopper may come back refused. */
const LENDERS: readonly string[] = ['snapmint']

/** Not paid, and nothing held: `authorized` is the lender's money already, never left behind. */
const UNPAID: readonly string[] = ['created', 'pending', 'failed', 'cancelled']
const OPEN: readonly string[] = OPEN_ATTEMPT_STATUSES

const REPLACED = 'Customer chose another way to pay'

const NOTE = (from: string, to: string) =>
  `The customer chose to pay with ${to} because the payment with ${from} did not go through.`

type PayableOrder = Pick<
  typeof order.$inferSelect,
  'status' | 'draftSource' | 'draftExpiredAt' | 'checkoutPaidAt' | 'paymentAdjustmentPaise'
>

/**
 * Whether the order page offers another way to pay: unpaid, its latest attempt is a lender's that
 * has not taken the money, and no fee or discount for that lender is inside the total (the amount
 * would be wrong on another gateway; such an order keeps "Retry payment").
 */
export function canPayAnotherWay(
  o: PayableOrder,
  latest: Pick<PaymentAttempt, 'provider' | 'status'> | undefined,
): boolean {
  if (!latest || !LENDERS.includes(latest.provider)) return false
  if (o.checkoutPaidAt || o.paymentAdjustmentPaise !== 0) return false
  if (o.status !== 'open' && !isOpenCheckoutDraft(o)) return false
  return UNPAID.includes(latest.status)
}

const orderAttempts = async (ctx: StoreContext, orderId: string) =>
  (await paymentAttempts(ctx, orderId)).filter((a) => a.purpose === 'order')

/**
 * Close the lender's attempt and open one on `gateway` for the same amount, under the order's row
 * lock. A second tap finds the gateway's attempt open and gets it back.
 */
async function switchFromLender(
  ctx: StoreContext,
  orderId: string,
  lender: PaymentProvider,
  gateway: PaymentProvider,
): Promise<PaymentAttempt> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId)).for('update')
  if (!o) throw new PaymentNotRetryable(orderId, 'not found', ctx.storeId)
  const attempts = await orderAttempts(ctx, orderId)
  if (attempts.some((a) => a.status === 'captured' && !a.refundNeeded)) {
    throw new PaymentNotRetryable(orderId, 'already paid', ctx.storeId)
  }
  const latest = attempts[0]
  if (latest?.provider === gateway.id && OPEN.includes(latest.status)) return latest
  if (!latest || latest.provider !== lender.id || !canPayAnotherWay(o, latest)) {
    throw new PaymentNotRetryable(orderId, 'no lender payment to replace', ctx.storeId)
  }
  // Authorised: the lender holds the money, so it is not ours to drop.
  if (attempts.some((a) => a.status === 'authorized')) {
    throw new PaymentNotRetryable(orderId, 'already authorized', ctx.storeId)
  }
  if (!(await hasPaymentTriesLeft(ctx, orderId))) {
    throw new PaymentNotRetryable(orderId, 'too many failed payments', ctx.storeId)
  }
  // Money the lender still takes after this is recorded and flagged to refund once the gateway
  // has been paid (`applyPaymentStatus`), as for any second payment.
  await ctx.tx
    .update(payment)
    .set({ status: 'cancelled', error: REPLACED })
    .where(
      and(
        eq(payment.orderId, orderId),
        eq(payment.provider, lender.id),
        eq(payment.purpose, 'order'),
        inArray(payment.status, ['created', 'pending']),
      ),
    )
  const attempt = await createPaymentAttempt(ctx, {
    orderId,
    provider: gateway.id,
    amountPaise: latest.amountPaise,
  })
  await ctx.tx.update(order).set({ paymentMethod: gateway.id }).where(eq(order.id, orderId))
  await recomputeOrderStatuses(ctx, orderId)
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId,
    body: NOTE(lender.label, gateway.label),
    author: 'system',
  })
  return attempt
}

/**
 * Pay an order a lender did not take through `gateway`. The lender is asked first: an order it
 * has been paid for is recorded as paid and nothing new is opened, and no answer opens nothing
 * either, so the shopper is never asked to pay twice.
 */
export async function payAnotherWay(
  db: Db,
  storeId: string,
  orderId: string,
  lender: PaymentProvider,
  gateway: PaymentProvider,
  shopperIp?: string | undefined,
): Promise<StartedPayment> {
  const asked = (
    await withStore(db, storeId, (tx) => orderAttempts({ storeId, tx }, orderId))
  ).filter((a) => a.provider === lender.id && a.providerRef)
  for (const a of asked) {
    const truth = await lender.fetchStatus(a.providerRef as string).catch(() => {
      throw new PaymentNotRetryable(orderId, 'the lender could not be asked', storeId)
    })
    if (truth.status !== 'captured' && truth.status !== 'authorized') continue
    const { status, providerPaymentId } = truth
    const applied = await withStore(db, storeId, (tx) =>
      applyPaymentStatus({ storeId, tx }, { paymentId: a.id, status, providerPaymentId }),
    )
    if (!applied) throw new PaymentNotRetryable(orderId, 'not found', storeId)
    return { ...attemptSnapshot(applied.payment), becameCaptured: applied.becameCaptured }
  }
  const attempt = await withStore(db, storeId, (tx) =>
    switchFromLender({ storeId, tx }, orderId, lender, gateway),
  )
  if (attempt.status !== 'created') return attemptSnapshot(attempt)
  return startPaymentAttempt(db, storeId, attempt.id, gateway, console, { shopperIp })
}
