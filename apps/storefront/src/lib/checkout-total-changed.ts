/** SOURCE OF TRUTH: the stopped Pay in the shopper's words — WHAT: the result `checkoutAction` returns for `TotalWentUp`, naming the new amount in the currency it is charged in, with the figures the next Pay may go up to / WHY: the order is only placed at a total the shopper has read */
import 'server-only'

import { type ShownTotal, TotalWentUp } from '@commerce/core'
import { formatMoney, isCurrency } from '@commerce/money'
import { checkoutTotalContent } from '@/data/checkout-total'
import { checkoutTotalContentHi } from '@/data/hi/checkout-total'
import type { CheckoutResult } from './checkout-result'

/** The words in the shopper's language: Hindi over English, key by key; English otherwise. */
const wordsFor = (locale: string) =>
  locale === 'hi' ? { ...checkoutTotalContent, ...checkoutTotalContentHi } : checkoutTotalContent

/** The total or the amount to pay now, as it is charged: the market's currency, else rupees. */
function amountOf(now: ShownTotal, rose: TotalWentUp['rose']): string {
  const m = now.market
  if (m && isCurrency(m.currency)) {
    return formatMoney(rose === 'total' ? m.totalMinor : m.payNowMinor, m.currency)
  }
  return formatMoney(rose === 'total' ? now.totalPaise : now.payNowPaise)
}

/** The result for a total that went up, or null when `err` is not one. `locale`: the market's. */
export function totalChangedResult(
  err: unknown,
  payment: string,
  locale = 'en',
): CheckoutResult | null {
  if (!(err instanceof TotalWentUp)) return null
  const copy = wordsFor(locale)
  const amount = amountOf(err.now, err.rose)
  return {
    error: err.rose === 'total' ? copy.totalChanged(amount) : copy.payNowChanged(amount),
    newTotal: { ...err.now, payment },
  }
}
