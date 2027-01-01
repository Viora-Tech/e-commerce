'use client'

import type { CheckoutFunnel } from '@commerce/core'
import { checkoutDropOffContent } from '@/data/drafts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { dropOffRows } from '@/lib/checkout-drop-off'

type CheckoutDropOffListProps = {
  /** Core `checkoutFunnel` for one period. */
  funnel: CheckoutFunnel
}

/**
 * The checkout steps in order (opened, contact entered, shipping chosen, payment started, paid),
 * each with its count and how many of the step before left there. Shared by the Abandoned
 * checkouts page's cards and the Analytics page's "Checkout drop-off" card.
 */
export default function CheckoutDropOffList({ funnel }: CheckoutDropOffListProps) {
  // Hooks
  const copy = useCopy(checkoutDropOffContent)
  const fmt = useFormat()

  // Render logic
  return (
    <ol className="flex flex-col gap-2.5">
      {dropOffRows(funnel).map((r) => (
        <li key={r.step} className="flex items-baseline justify-between gap-3 text-body">
          <span className="min-w-0">
            <span className="text-ink-strong">{copy.steps[r.step]}</span>
            {r.step === 'paid' ? (
              <span className="block text-caption text-muted-foreground">{copy.paidHint}</span>
            ) : null}
          </span>
          <span className="flex shrink-0 items-baseline gap-3">
            {r.dropPct === null ? null : (
              <span
                className={
                  r.dropPct > 0
                    ? 'text-caption text-destructive'
                    : 'text-caption text-muted-foreground'
                }
              >
                {r.dropPct > 0 ? copy.drop(`${fmt.number(r.dropPct)}%`) : copy.noDrop}
              </span>
            )}
            <span className="font-medium tabular-nums text-ink-strong">{fmt.number(r.count)}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}
