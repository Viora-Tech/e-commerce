'use client'

import type { CheckoutFunnel } from '@commerce/core'
import DataCard from '@/components/layout/data-card'
import { checkoutDropOffContent } from '@/data/drafts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { dropOffRows } from '@/lib/checkout-drop-off'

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
  const fmt = useFormat()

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
            <ol className="flex flex-col gap-2.5">
              {dropOffRows(p.funnel).map((r) => (
                <li key={r.step} className="flex items-baseline justify-between gap-3 text-body">
                  <span className="min-w-0">
                    <span className="text-ink-strong">{copy.steps[r.step]}</span>
                    {r.step === 'paid' ? (
                      <span className="block text-caption text-muted-foreground">
                        {copy.paidHint}
                      </span>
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
                    <span className="font-medium tabular-nums text-ink-strong">
                      {fmt.number(r.count)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </DataCard>
      ))}
    </section>
  )
}
