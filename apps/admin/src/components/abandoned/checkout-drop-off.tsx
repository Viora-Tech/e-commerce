'use client'

import type { CheckoutFunnel } from '@commerce/core'
import DataCard from '@/components/layout/data-card'
import { checkoutDropOffContent } from '@/data/drafts'
import { useCopy } from '@/hooks/use-copy'
import CheckoutDropOffList from './checkout-drop-off-list'

type CheckoutDropOffProps = {
  /** `orders.checkoutDropOff`: the last 7 and the last 30 days. */
  week: CheckoutFunnel
  month: CheckoutFunnel
}

/**
 * The Abandoned checkouts page's drop-off cards (owner, 12 Dec 2026): for the last 7 and 30
 * days, checkouts opened, then contact entered, shipping chosen, payment started and paid,
 * each with how many of the step before left there. Counting starts with the checkout stamps
 * of 12 Dec 2026, so older checkouts are not in it.
 */
export default function CheckoutDropOff({ week, month }: CheckoutDropOffProps) {
  // Hooks
  const copy = useCopy(checkoutDropOffContent)

  // Render logic
  const periods = [
    { key: 'week', title: copy.week, funnel: week },
    { key: 'month', title: copy.month, funnel: month },
  ] as const

  return (
    <section aria-label={copy.heading} className="grid gap-4 md:grid-cols-2">
      {periods.map((p) => (
        <DataCard key={p.key} title={`${copy.heading} · ${p.title}`}>
          {p.funnel.opened === 0 ? (
            <p className="text-caption text-muted-foreground">{copy.none}</p>
          ) : (
            <CheckoutDropOffList funnel={p.funnel} />
          )}
        </DataCard>
      ))}
    </section>
  )
}
