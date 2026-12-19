/** SOURCE OF TRUTH: an item that ran out during checkout — WHAT: which lines the page shows as sold out, and when a stopped Pay's message goes / WHY: the shopper can remove the item and go on paying */
import type { CartLineView } from '@commerce/core'
import type { CheckoutProblem } from './checkout-result'

/** The item a stopped Pay named, or null. */
function stoppedOn(problem: CheckoutProblem | null): string | null {
  if (!problem || typeof problem === 'string' || !('soldOut' in problem)) return null
  return problem.soldOut ?? null
}

/**
 * The lines to remove before paying. A pre-order sells past stock, so it counts only when Pay was
 * stopped on it (its campaign ended while the page was open).
 */
export function soldOutLines<
  T extends Pick<CartLineView, 'variantId' | 'available' | 'preorder' | 'giftCard'>,
>(lines: readonly T[], problem: CheckoutProblem | null): T[] {
  const stopped = stoppedOn(problem)
  return lines.filter(
    (l) => !l.giftCard && l.available < 1 && (!l.preorder || l.variantId === stopped),
  )
}

/** The message still to show: one about a sold-out item goes once that item left the order. */
export function openProblem(
  problem: CheckoutProblem | null,
  lines: readonly Pick<CartLineView, 'variantId'>[],
): CheckoutProblem | null {
  const stopped = stoppedOn(problem)
  return stopped && !lines.some((l) => l.variantId === stopped) ? null : problem
}
