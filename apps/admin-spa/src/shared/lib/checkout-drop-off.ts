/**
 * WHAT:  the Abandoned checkouts page's drop-off rows: each checkout step's count and how many
 *        of the step before it left there, in whole per cent.
 * WHY:   the owner sees where shoppers leave checkout (owner, 12 Dec 2026); the counts come
 *        from `orders.checkoutDropOff` (core `checkoutFunnel`).
 * WHERE: components/abandoned/checkout-drop-off.tsx.
 */
import type { CheckoutFunnel, CheckoutFunnelStep } from '@commerce/core'

/** The steps in order (core `CHECKOUT_FUNNEL_STEPS`; the barrel is server-only). */
export const DROP_OFF_STEPS: readonly CheckoutFunnelStep[] = [
  'opened',
  'contact',
  'shipping',
  'paymentStarted',
  'paid',
]

export type DropOffRow = {
  step: CheckoutFunnelStep
  count: number
  /** Per cent of the step before that did not reach this one; null for the first step or after 0. */
  dropPct: number | null
}

export function dropOffRows(f: CheckoutFunnel): DropOffRow[] {
  return DROP_OFF_STEPS.map((step, i) => {
    const before = i === 0 ? undefined : f[DROP_OFF_STEPS[i - 1] as CheckoutFunnelStep]
    const count = f[step]
    const dropPct =
      before === undefined || before === 0
        ? null
        : Math.round((Math.max(before - count, 0) / before) * 100)
    return { step, count, dropPct }
  })
}
