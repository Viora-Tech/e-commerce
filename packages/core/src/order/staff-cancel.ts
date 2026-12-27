/** SOURCE OF TRUTH: cancelOrderByStaff — WHAT: the order page's "Cancel order" with a reason, restock, notify and refund choice / WHY: one call cancels, gives stock back (or not), refunds the chosen way and records it on the timeline */

import { order, orderNote } from '@commerce/db'
import { formatMoney } from '@commerce/money'
import type { PaymentProvider } from '@commerce/payments'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { insertOutboxEvent } from '../outbox/write'
import { cancelsWithoutRefund, canStaffCancel } from './edit-rules'
import { type RefundMethod, RefundNotAllowed } from './refund'
import { type RefundRoute, refundOptions, refundOrderAmount } from './refund-routes'
import { cancelOrder } from './status'
import { assertOrderPaymentInStore } from './store-scope'
import { takeOverImportedOrder } from './takeover'

class OrderNotCancellable extends CommerceError {
  constructor(orderId: string, status: string, storeId?: string) {
    super(
      'ORDER_NOT_CANCELLABLE',
      `Order ${orderId} is ${status}: only an order that has not been shipped can be cancelled`,
      { storeId },
    )
  }
}

/** "Cancel orders" on the list's selection reached an order whose money needs a refund decision. */
class OrderNeedsRefundDecision extends CommerceError {
  constructor(orderId: string, storeId?: string) {
    super(
      'ORDER_NEEDS_REFUND_DECISION',
      `Order ${orderId} has money to refund: cancel it from its page to choose how it goes back`,
      { storeId },
    )
  }
}

/** The cancellation charge is not a whole number of paise above nothing and below what is paid. */
export class CancellationChargeRefused extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('CANCELLATION_CHARGE_REFUSED', message, { storeId })
  }
}

/**
 * "Keep a cancellation charge" (owner, 22 Dec 2026): part of the money stays with the store and
 * the rest goes back. A percent of what is left to refund, or an amount in paise.
 */
export type CancellationCharge = { percent: number } | { amountPaise: number }

/**
 * The charge in paise, worked out here from what is left to refund (never from a client
 * amount). A percent is rounded to whole paise. Refused unless it is above nothing and below
 * the whole amount, so something always goes back.
 */
function cancellationChargePaise(
  charge: CancellationCharge,
  refundablePaise: number,
  storeId?: string,
): number {
  const paise =
    'percent' in charge
      ? Number.isFinite(charge.percent) && charge.percent > 0 && charge.percent < 100
        ? Math.round((refundablePaise * charge.percent) / 100)
        : 0
      : charge.amountPaise
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new CancellationChargeRefused('The cancellation charge must be more than zero', storeId)
  }
  if (paise >= refundablePaise) {
    throw new CancellationChargeRefused(
      `The cancellation charge must be less than the ${formatMoney(refundablePaise, 'INR', { showZeroDecimals: true })} left to refund`,
      storeId,
    )
  }
  return paise
}

/** Why staff cancelled, Shopify-style (#125); stored on the order with the optional note. */
export const ORDER_CANCEL_REASONS = ['customer', 'inventory', 'fraud', 'declined', 'other'] as const
export type OrderCancelReason = (typeof ORDER_CANCEL_REASONS)[number]

/** The timeline's words for each reason. */
const REASON_WORDS: Record<OrderCancelReason, string> = {
  customer: 'Customer changed their mind',
  inventory: 'Out of stock',
  fraud: 'Fraudulent or suspicious order',
  declined: 'Payment declined',
  other: 'Other',
}

export type StaffCancelInput = {
  orderId: string
  /** The reason picked from the list. */
  reasonCode?: OrderCancelReason | undefined
  /** An optional note in the merchant's words (before #125, the only reason); on the timeline. */
  reason?: string | undefined
  /** Put the unsent items back on sale. Off: written off, availability stays as it is. */
  restock: boolean
  /** Send the shopper the "order cancelled" message. */
  notifyCustomer: boolean
  /** How the money taken goes back (`refund-routes.ts`). */
  refund: RefundRoute
  /**
   * Keep part of the money (`cancellationChargePaise`); the rest goes back by `refund`. Only
   * with a route that refunds now and money to refund; the server works out both amounts.
   */
  cancellationCharge?: CancellationCharge | undefined
  author: string
  /** For `store_credit`: the settings secret (a customer made from a guest order's phone stores it encrypted). */
  settingsSecret?: string | undefined
  /** For `store_credit`: the last day the credit can be spent (YYYY-MM-DD); none, it never expires. */
  storeCreditExpiresOn?: string | null | undefined
  /**
   * Store credit the order spent, coming back on the cancel: staff's expiry (a day, or null for
   * never), pre-filled in the dialog with the original. Left out, it keeps its original dates.
   */
  returnedCreditExpiresOn?: string | null | undefined
  /**
   * With `manual` ("Already refunded another way", owner 27 Dec 2026): how the merchant sent
   * the money back. Stored on the refund rows, as the payment card's Refund dialog does.
   */
  refundMethod?: ManualRefundMethod | undefined
  /** With `manual`: the UPI / bank reference, kept with the refund's reason and on the timeline. */
  refundReference?: string | undefined
  /**
   * The Orders list's bulk "Cancel orders" (#1408): refuse (`OrderNeedsRefundDecision`), changing
   * nothing, unless the order is worked here and has no money to give back. Checked inside the
   * same locked transaction, so a payment that lands after the list loaded is never lost.
   */
  onlyWithoutRefund?: boolean | undefined
}

/** How money already sent back by hand went: the refund methods without store credit. */
export type ManualRefundMethod = Exclude<RefundMethod, 'store_credit'>

/** The timeline's words for a manual refund's method. */
const METHOD_WORDS: Record<ManualRefundMethod, string> = {
  upi: 'UPI',
  bank_transfer: 'bank transfer',
  cash: 'cash',
  cheque: 'cheque',
  other: 'another way',
}

/** "(UPI, ref 4321)" after a manual refund; empty when neither was given or the route is not manual. */
const manualDetail = (input: {
  refund: RefundRoute
  refundMethod?: ManualRefundMethod | undefined
  refundReference?: string | undefined
}): string => {
  if (input.refund !== 'manual') return ''
  const ref = input.refundReference?.trim()
  const parts = [
    input.refundMethod ? METHOD_WORDS[input.refundMethod] : '',
    ref ? `ref ${ref}` : '',
  ].filter(Boolean)
  return parts.length > 0 ? ` (${parts.join(', ')})` : ''
}

const ROUTE_WORDS: Record<RefundRoute, string> = {
  original: 'refunded to the original payment',
  manual: 'marked as refunded by hand',
  store_credit: 'given back as store credit',
  none: 'not refunded',
}

/** The timeline line: who cancelled, why, and what happened to the stock and the money. */
const CANCEL_NOTE = (input: {
  reasonCode?: OrderCancelReason | undefined
  reason?: string | undefined
  restock: boolean
  notifyCustomer: boolean
  refund: RefundRoute
  refundMethod?: ManualRefundMethod | undefined
  refundReference?: string | undefined
  refundedPaise: number
  /** Kept on purpose as the cancellation charge. */
  chargePaise: number
  /** Money taken that is still with the store after the cancel (chosen: no refund). */
  keptPaise: number
}) =>
  [
    'Order cancelled.',
    input.reasonCode ? `Reason: ${REASON_WORDS[input.reasonCode]}.` : '',
    input.reason?.trim() ? `${input.reasonCode ? 'Note' : 'Reason'}: ${input.reason.trim()}.` : '',
    input.restock ? 'Items restocked.' : 'Items not restocked.',
    input.chargePaise > 0
      ? `Cancellation charge ${formatMoney(input.chargePaise, 'INR', { showZeroDecimals: true })} kept, ${formatMoney(input.refundedPaise, 'INR', { showZeroDecimals: true })} ${ROUTE_WORDS[input.refund]}${manualDetail(input)}.`
      : input.refundedPaise > 0
        ? `${formatMoney(input.refundedPaise, 'INR', { showZeroDecimals: true })} ${ROUTE_WORDS[input.refund]}${manualDetail(input)}.`
        : input.keptPaise > 0
          ? `Not refunded: ${formatMoney(input.keptPaise, 'INR', { showZeroDecimals: true })} left to refund.`
          : 'Nothing to refund.',
    input.notifyCustomer ? 'Customer notified.' : 'Customer not notified.',
  ]
    .filter(Boolean)
    .join(' ')

/**
 * Cancel from the order page. An imported order still open is taken over first
 * (`takeOverImportedOrder`), so its stock is handled like any order's. The refund route is
 * checked before anything changes (the whole call is one transaction: a gateway that refuses
 * rolls the cancel back). Then the order is cancelled (`cancelOrder`: stock released or written
 * off, gift cards returned, the shopper told when asked), what is left of the money goes back
 * the chosen way, and the timeline records it. Apps hear `order.cancelled` either way.
 */
export async function cancelOrderByStaff(
  ctx: StoreContext,
  input: StaffCancelInput,
  providers: readonly PaymentProvider[],
): Promise<typeof order.$inferSelect> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, input.orderId)).for('update')
  if (!o) throw new OrderNotCancellable(input.orderId, 'missing', ctx.storeId)
  if (!canStaffCancel(o)) {
    throw new OrderNotCancellable(
      input.orderId,
      o.importedFrom ? 'imported history' : o.status,
      ctx.storeId,
    )
  }
  if (input.onlyWithoutRefund && !cancelsWithoutRefund(o)) {
    throw new OrderNeedsRefundDecision(input.orderId, ctx.storeId)
  }
  // A payment written under another store (#2573): only Refund: Later can go ahead.
  if (input.refund !== 'none') await assertOrderPaymentInStore(ctx, input.orderId)
  if (o.importedFrom) await takeOverImportedOrder(ctx, input.orderId, input.author)
  const before = await refundOptions(ctx, input.orderId, providers)
  if (input.onlyWithoutRefund && before.refundablePaise > 0) {
    throw new OrderNeedsRefundDecision(input.orderId, ctx.storeId)
  }
  if (input.cancellationCharge) {
    if (input.refund === 'none') {
      throw new CancellationChargeRefused(
        'A cancellation charge needs a refund now: choose how the rest goes back',
        ctx.storeId,
      )
    }
    // Checked on what is paid now, so a bad charge changes nothing; checked again below.
    cancellationChargePaise(input.cancellationCharge, before.refundablePaise, ctx.storeId)
  }
  if (input.refund === 'original' && before.refundablePaise > 0 && !before.original) {
    throw new RefundNotAllowed(
      'This payment cannot be refunded from here; mark it as refunded by hand instead',
      ctx.storeId,
    )
  }
  await cancelOrder(ctx, input.orderId, {
    restock: input.restock,
    notifyCustomer: input.notifyCustomer,
    storeCreditExpiresOn: input.returnedCreditExpiresOn,
  })
  await ctx.tx
    .update(order)
    .set({ cancelReason: input.reasonCode ?? null, cancelNote: input.reason?.trim() || null })
    .where(eq(order.id, input.orderId))
  // `order.cancel_notice` already reaches apps as a cancel; without it they still must hear it.
  if (!input.notifyCustomer) {
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'order.cancelled', { orderId: input.orderId })
  }
  // Gift cards went back inside the cancel; this is what is left.
  const left = await refundOptions(ctx, input.orderId, providers)
  // The charge is worked out on what is left once gift cards went back, like the refund.
  const chargePaise =
    input.cancellationCharge && input.refund !== 'none'
      ? cancellationChargePaise(input.cancellationCharge, left.refundablePaise, ctx.storeId)
      : 0
  const refundedPaise = input.refund === 'none' ? 0 : left.refundablePaise - chargePaise
  const reference = input.refund === 'manual' ? input.refundReference?.trim() : undefined
  const baseReason =
    input.reason?.trim() ||
    (input.reasonCode ? REASON_WORDS[input.reasonCode] : null) ||
    'Order cancelled'
  await refundOrderAmount(ctx, {
    orderId: input.orderId,
    amountPaise: refundedPaise,
    route: input.refund,
    // The refund row has no reference column: the payment card shows it with the reason.
    reason: reference ? `${baseReason} (ref ${reference})` : baseReason,
    manualMethod: input.refund === 'manual' ? input.refundMethod : undefined,
    providers,
    returnedCreditExpiresOn: input.returnedCreditExpiresOn,
    storeCredit:
      input.refund === 'store_credit' && input.settingsSecret
        ? {
            secret: input.settingsSecret,
            createdBy: input.author,
            expiresOn: input.storeCreditExpiresOn ?? null,
          }
        : undefined,
  })
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId: input.orderId,
    body: CANCEL_NOTE({
      ...input,
      refundedPaise,
      chargePaise,
      keptPaise: input.refund === 'none' ? left.refundablePaise : 0,
    }),
    author: input.author,
  })
  const [after] = await ctx.tx.select().from(order).where(eq(order.id, input.orderId))
  if (!after) throw new OrderNotCancellable(input.orderId, 'missing', ctx.storeId)
  return after
}
