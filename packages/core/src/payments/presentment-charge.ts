/** SOURCE OF TRUTH: payments in a market's currency — WHAT: what a gateway is asked to charge, capture and refund when an order abroad is paid in its market's currency (USD, GBP…), and the rupee figures those map back to / WHY: the order and its payment rows book rupees (reports, GST, profit), but the shopper on /us pays dollars; every gateway amount must be converted at the payment's own rate, the same way each time */
import { minorDigits } from '@commerce/money'
import type { PresentmentCharge } from '@commerce/payments'

const RUPEES = 'INR'

/** The market currency an order's money was shown in, when it is not rupees. */
type OrderPresentment = {
  totalPaise: number
  presentmentCurrency: string | null
  presentmentTotalMinor: number | null
}

/** A payment row's own currency columns (`payment.currency`, `payment.amount_minor`). */
type PaymentCurrency = {
  amountPaise: number
  currency: string
  amountMinor: number | null
}

/**
 * What an attempt for `amountPaise` of this order charges in the market's currency; null for
 * an order in rupees (or one recorded before the presentment columns were filled). The whole
 * order is its presentment total exactly as checkout showed it; a part (a pre-order deposit,
 * the rest after a gift card or store credit) is that total in proportion, rounded once.
 */
export function attemptPresentment(
  o: OrderPresentment,
  amountPaise: number,
): PresentmentCharge | null {
  const currency = o.presentmentCurrency?.toUpperCase()
  if (!currency || currency === RUPEES || o.presentmentTotalMinor == null) return null
  // Two-decimal currencies only (USD, GBP, EUR, AED, CAD, AUD…): Razorpay's docs disagree on
  // how three-decimal ones (KWD, OMR, BHD) are sent and refunded, so those still pay rupees.
  if (minorDigits(currency) !== 2) return null
  if (o.totalPaise <= 0 || amountPaise <= 0) return null
  const amountMinor =
    amountPaise === o.totalPaise
      ? o.presentmentTotalMinor
      : Math.round((o.presentmentTotalMinor * amountPaise) / o.totalPaise)
  return amountMinor > 0 ? { currency, amountMinor } : null
}

/** The payment's own charge in another currency; null when it was taken in rupees. */
export function paymentPresentment(p: PaymentCurrency): PresentmentCharge | null {
  if (p.currency.toUpperCase() === RUPEES || p.amountMinor == null) return null
  return { currency: p.currency.toUpperCase(), amountMinor: p.amountMinor }
}

/** `paise` of a payment in its own currency's minor units, at the payment's rate. */
function toMinor(p: PaymentCurrency & { amountMinor: number }, paise: number): number {
  if (paise >= p.amountPaise) return p.amountMinor
  return Math.round((p.amountMinor * paise) / p.amountPaise)
}

/**
 * A refund of `paise` on a payment taken in another currency, in that currency's minor units.
 * Worked out as the difference of the running totals (before and after this refund), so part
 * refunds that add up to the whole payment add up to exactly what was charged, never a cent
 * more. Null on a rupee payment.
 */
export function refundPresentment(
  p: PaymentCurrency,
  alreadyRefundedPaise: number,
  paise: number,
): PresentmentCharge | null {
  const charge = paymentPresentment(p)
  if (!charge) return null
  const row = { ...p, amountMinor: charge.amountMinor }
  const amountMinor =
    toMinor(row, alreadyRefundedPaise + paise) - toMinor(row, alreadyRefundedPaise)
  return { currency: charge.currency, amountMinor: Math.max(0, amountMinor) }
}

/**
 * A gateway amount in the payment's own currency as rupees, at the payment's rate (a refund
 * made on the gateway's dashboard). Rupee payments pass straight through.
 */
export function paiseFromGateway(p: PaymentCurrency, gatewayAmount: number): number {
  const charge = paymentPresentment(p)
  if (!charge || charge.amountMinor <= 0) return Math.round(gatewayAmount)
  if (gatewayAmount >= charge.amountMinor) return p.amountPaise
  return Math.round((p.amountPaise * gatewayAmount) / charge.amountMinor)
}

/**
 * True when a gateway reports less money than the attempt was for, compared in the currency
 * the attempt was charged in. A report in another currency than the attempt's never counts.
 */
export function gatewayAmountShort(
  p: PaymentCurrency,
  reported: number,
  reportedCurrency: string | null | undefined,
): boolean {
  if (!Number.isFinite(reported)) return true
  const charge = paymentPresentment(p)
  const currency = (reportedCurrency ?? RUPEES).toUpperCase()
  if (charge) return currency !== charge.currency || reported < charge.amountMinor
  return currency !== RUPEES || reported < p.amountPaise
}
