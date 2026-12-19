/** What `checkoutAction` hands back when it does not redirect: a refusal (with links), or a question. */

import type { ShownTotal } from '@commerce/core'

export type CheckoutLink = { href: string; label: string }

export type CheckoutResult =
  | {
      error: string
      /** "Complete payment", "Change payment method": the shopper's own earlier order. */
      links?: CheckoutLink[] | undefined
      /**
       * Ways to pay checkout cannot offer now (a gateway refused the store's keys): the form drops
       * them and picks the next one; the next Pay goes on the same order.
       */
      unavailable?: string[] | undefined
      /**
       * Pay was stopped because more would be charged than the page showed: the figures `error`
       * names, for this way to pay. The form reads the page's prices again.
       */
      newTotal?: (ShownTotal & { payment: string }) | undefined
      /** The variant that ran out, when Pay was stopped on it. The form reads the cart again. */
      soldOut?: string | undefined
    }
  | {
      /** The same items were placed a little while ago: "Order again?" before a second order. */
      confirmAgain: { message: string; links: CheckoutLink[]; orderAgain: string }
    }
  | undefined

/** What the form keeps between submits: a plain message, or a refusal or question with links. */
export type CheckoutProblem = string | NonNullable<CheckoutResult>

/** The words of a problem; null for an "Order again?" question, which has its own panel. */
export function problemText(p: CheckoutProblem | null): string | null {
  if (p === null || typeof p === 'string') return p
  return 'error' in p ? p.error : null
}
