/** SOURCE OF TRUTH: the total on screen when Pay is pressed — WHAT: the figures checkout sends for the server to compare with what it is about to charge (core `order/shown-total.ts`) / WHY: a price that went up while the page was open must be seen before it is paid */
import type { CartView, ShownTotal } from '@commerce/core'
import { type MarketPricing, presentmentCartMinor } from '@commerce/money'
import type { CheckoutProblem } from './checkout-result'

type OnScreen = {
  cart: Pick<CartView, 'lines' | 'subtotalPaise'>
  totals: { totalPaise: number; payNowPaise: number }
  /** The page's market when it shows another currency than rupees. */
  pricing: MarketPricing | null
  /** The way to pay the totals are for. */
  payment: string
  /** The message on screen: after a stopped Pay it names the new total. */
  problem: CheckoutProblem | null
}

/** The figures a stopped Pay named, while its message shows and the way to pay is the same. */
function namedInMessage(problem: CheckoutProblem | null, payment: string): ShownTotal | null {
  if (!problem || typeof problem === 'string' || !('newTotal' in problem)) return null
  return problem.newTotal?.payment === payment ? problem.newTotal : null
}

/**
 * The summary's total and the Pay button's amount, converted as the summary converts them. The
 * message of a stopped Pay counts as shown too, so pressing Pay again goes through even where the
 * summary cannot work the new total out by itself.
 */
export function shownOnPay({ cart, totals, pricing, payment, problem }: OnScreen): ShownTotal {
  const minor = (paise: number) =>
    pricing ? presentmentCartMinor(paise, cart.lines, cart.subtotalPaise, pricing) : paise
  const market =
    pricing && pricing.currency.toUpperCase() !== 'INR'
      ? {
          currency: pricing.currency.toUpperCase(),
          totalMinor: minor(totals.totalPaise),
          payNowMinor: minor(totals.payNowPaise),
        }
      : null
  const named = namedInMessage(problem, payment)
  const inMessage = named?.market ?? null
  return {
    totalPaise: Math.max(totals.totalPaise, named?.totalPaise ?? 0),
    payNowPaise: Math.max(totals.payNowPaise, named?.payNowPaise ?? 0),
    market:
      market && inMessage?.currency === market.currency
        ? {
            currency: market.currency,
            totalMinor: Math.max(market.totalMinor, inMessage.totalMinor),
            payNowMinor: Math.max(market.payNowMinor, inMessage.payNowMinor),
          }
        : (inMessage ?? market),
  }
}
