import { order, payment, refund } from '@commerce/db'
import type { PaymentProvider } from '@commerce/payments'
import { and, eq, ne, sum } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { refundToStoreCredit, StoreCreditError } from '../customers/store-credit'
import { CommerceError } from '../errors'
import { changeGiftCardBalance, GIFT_CARD_PROVIDER } from '../gift-cards/service'
import { refundPresentment } from '../payments/presentment-charge'
import { STORE_CREDIT_PROVIDER } from '../payments/split-tender'
import { recomputeOrderStatuses } from './recompute'
import { OrderPaymentInAnotherStore } from './store-scope'

/**
 * How money recorded by hand went back. `store_credit` puts the amount on the customer's store
 * credit balance instead of returning money; the rest only record what the merchant did.
 */
export const REFUND_METHODS = [
  'upi',
  'bank_transfer',
  'cash',
  'cheque',
  'store_credit',
  'other',
] as const
export type RefundMethod = (typeof REFUND_METHODS)[number]

export type RefundInput = {
  paymentId: string
  amountPaise: number
  reason?: string | undefined
  /**
   * Record the refund without asking the gateway: the merchant sent the money back another way
   * (UPI, cash), or the payment was taken on another platform (an imported order). Stored as
   * `manual`, like a cash on delivery refund. Gift card money still goes back onto its card.
   */
  manual?: boolean | undefined
  /**
   * How a refund recorded by hand went back (`REFUND_METHODS`). `store_credit` goes onto the
   * store credit balance of the order's customer (found or made from the order's email or
   * phone, `storeCreditHolder`); never a gift card code.
   */
  method?: RefundMethod | undefined
  /** Settings secret: a customer record made for store credit stores its phone encrypted. */
  secret?: string | undefined
  /** The store credit history line; "Refund for order #N" when left out. */
  storeCreditReason?: string | undefined
  /** Staff member's email, recorded on the store credit history line. */
  createdBy?: string | null | undefined
  /**
   * When store credit given here expires: a day (`YYYY-MM-DD`, the last day it can be spent) or
   * null for never. Left out, money refunded to store credit never expires, and a store credit
   * payment coming back keeps the expiry of the credit it was spent from.
   */
  storeCreditExpiresOn?: string | null | undefined
}

export class RefundNotAllowed extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('REFUND_NOT_ALLOWED', message, { storeId })
  }
}

/**
 * Methods settled outside the platform: the merchant hands the money back
 * over UPI or cash, and the row only records that it happened.
 */
const OFFLINE_PROVIDERS = new Set(['cod', 'manual'])

/** Paise already refunded on a payment, across every recorded refund that did not fail. */
export async function refundedPaise(ctx: StoreContext, paymentId: string): Promise<number> {
  const [row] = await ctx.tx
    .select({ total: sum(refund.amountPaise) })
    .from(refund)
    .where(and(eq(refund.paymentId, paymentId), ne(refund.status, 'failed')))
  return Number(row?.total ?? 0)
}


/** The gateway's own reason for refusing a refund, in a sentence staff can act on. */
export function gatewayRefusal(provider: string, err: unknown): string {
  const e = err as { error?: { description?: unknown }; message?: unknown } | null
  const said =
    (typeof e?.error?.description === 'string' && e.error.description) ||
    (err instanceof Error && err.message) ||
    ''
  const name = provider.charAt(0).toUpperCase() + provider.slice(1)
  return said
    ? `${name} refused the refund: ${said.trim().replace(/\.?$/, '.')}`
    : `${name} refused the refund. Try again, or choose Refund: Later.`
}

/**
 * Refund part or all of a captured payment. The gateway is asked first so a
 * declined refund never leaves a row claiming the money went back; offline
 * methods skip the gateway and are recorded as `manual`. When the whole
 * capture is returned the payment flips to `refunded`.
 */
export async function refundPayment(
  ctx: StoreContext,
  provider: PaymentProvider | null,
  input: RefundInput,
) {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new RefundNotAllowed('Refund amount must be a positive whole number of paise')
  }
  /* Lock the payment until the transaction ends, so two refunds of one payment
     run one after the other and the second sees the first in its total. Without
     it both read the same refunded sum and together return more than was
     captured. Pattern from Medusa's lock-then-recheck (MIT). */
  const [head] = await ctx.tx
    .select({ orderId: payment.orderId })
    .from(payment)
    .where(eq(payment.id, input.paymentId))
  if (!head) throw new RefundNotAllowed('Payment not found')
  /* Order first, then payment: the same lock order as applyPaymentStatus, so a
     refund racing a webhook on the same order waits instead of deadlocking. */
  await ctx.tx.select({ id: order.id }).from(order).where(eq(order.id, head.orderId)).for('update')
  const [p] = await ctx.tx
    .select()
    .from(payment)
    .where(eq(payment.id, input.paymentId))
    .for('update')
  if (!p) throw new RefundNotAllowed('Payment not found')
  // Seen only on a login that bypasses RLS: another store's payment row on this order (#2573).
  if (p.storeId !== ctx.storeId) throw new OrderPaymentInAnotherStore(ctx.storeId)
  if (p.status !== 'captured' && p.status !== 'refunded') {
    throw new RefundNotAllowed('Only captured payments can be refunded')
  }
  const already = await refundedPaise(ctx, p.id)
  const remaining = p.amountPaise - already
  if (input.amountPaise > remaining) {
    throw new RefundNotAllowed(`Only ${remaining} paise left to refund on this payment`)
  }

  // Money paid from a gift card goes back onto that same card, whatever was asked; money paid
  // from store credit goes back onto the store credit balance.
  const toGiftCard = p.provider === GIFT_CARD_PROVIDER
  const storeCredit =
    (input.method === 'store_credit' || p.provider === STORE_CREDIT_PROVIDER) && !toGiftCard
  const offline =
    OFFLINE_PROVIDERS.has(p.provider) || ((input.manual === true || storeCredit) && !toGiftCard)
  const method = storeCredit ? 'store_credit' : offline ? (input.method ?? null) : null
  // Store credit lives only on the customer's balance: refused (and nothing moves) when the
  // order has nobody to hold it.
  if (storeCredit) {
    await refundToStoreCredit(ctx, {
      orderId: p.orderId,
      amountPaise: input.amountPaise,
      secret: input.secret,
      staffEmail: input.createdBy,
      reason: input.storeCreditReason,
      expiresOn: input.storeCreditExpiresOn,
      spent: p.provider === STORE_CREDIT_PROVIDER,
    }).catch((err: unknown) => {
      if (err instanceof StoreCreditError) throw new RefundNotAllowed(err.message, ctx.storeId)
      throw err
    })
  }
  let status: 'pending' | 'processed' | 'manual' = 'manual'
  let providerRefundId: string | null = null
  let refundCurrency: { currency: string; amountMinor: number } | null = null
  if (toGiftCard) {
    // Money paid from a gift card goes back onto the same card.
    if (!p.providerPaymentId) throw new RefundNotAllowed('Gift card payment has no card')
    status = 'processed'
    providerRefundId = p.providerPaymentId
  } else if (!offline) {
    if (!provider) throw new RefundNotAllowed(`Payment provider ${p.provider} is not installed`)
    if (!p.providerPaymentId) {
      throw new RefundNotAllowed('Gateway has not reported a payment id for this payment yet')
    }
    // Markets: a payment taken in dollars goes back in dollars, at the payment's own rate.
    const presentment = refundPresentment(p, already, input.amountPaise)
    if (presentment && presentment.amountMinor <= 0) {
      throw new RefundNotAllowed('This refund is less than one unit of the payment currency')
    }
    const r = await provider
      .refund(p.providerPaymentId, input.amountPaise, input.reason, {
        providerRef: p.providerRef,
        refundKey: `rf_${p.id.replace(/-/g, '').slice(0, 20)}_${already}`,
        whole: already === 0 && input.amountPaise >= p.amountPaise,
        ...(presentment ? { presentment } : {}),
      })
      .catch((err: unknown) => {
        // A gateway refusal (Razorpay: low balance, payment not settled...) used to reach staff
        // as "Internal server error" and roll the cancel back with no reason (#1968).
        if (err instanceof CommerceError) throw err
        throw new RefundNotAllowed(gatewayRefusal(p.provider, err), ctx.storeId)
      })
    refundCurrency = presentment
    status = r.status
    providerRefundId = r.providerRefundId
  } else if (!storeCredit) {
    // Sent back by hand (a transfer abroad): the row says what that is in the payment's currency.
    refundCurrency = refundPresentment(p, already, input.amountPaise)
  }

  const [row] = await ctx.tx
    .insert(refund)
    .values({
      storeId: ctx.storeId,
      orderId: p.orderId,
      paymentId: p.id,
      amountPaise: input.amountPaise,
      reason: input.reason ?? null,
      status,
      providerRefundId,
      method,
      giftCardId: null,
      ...(refundCurrency
        ? { currency: refundCurrency.currency, amountMinor: refundCurrency.amountMinor }
        : {}),
    })
    .returning()
  if (toGiftCard && row && p.providerPaymentId) {
    await changeGiftCardBalance(ctx, {
      giftCardId: p.providerPaymentId,
      amountPaise: input.amountPaise,
      kind: 'refund',
      orderId: p.orderId,
      paymentId: p.id,
      note: input.reason,
    })
  }
  if (already + input.amountPaise >= p.amountPaise) {
    await ctx.tx.update(payment).set({ status: 'refunded' }).where(eq(payment.id, p.id))
  }
  await recomputeOrderStatuses(ctx, p.orderId)
  return row ?? null
}
