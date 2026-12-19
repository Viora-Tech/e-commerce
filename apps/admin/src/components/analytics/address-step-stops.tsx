'use client'

import type { AddressStepStops as Stops } from '@commerce/core'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy, useFormat } from '@/hooks/use-copy'

type AddressStepStopsProps = {
  /** `analytics.checkoutDropOff`'s `addressStops` for the page's range. */
  stops: Stops
}

/** Whole per cent of `n` in `total`; 0 when there is no total. */
const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0)

/**
 * Under the Checkout drop-off card's steps (owner, 18 Dec 2026): for shoppers who filled part of
 * the address and did not order, the last field each one left, with count and share, and how
 * often the PIN code filled the city and state. Field names only; nothing typed is stored.
 */
export default function AddressStepStops({ stops }: AddressStepStopsProps) {
  // Hooks
  const { addressStops: copy } = useCopy(analyticsDashboardContent)
  const fmt = useFormat()

  // Render logic
  return (
    <section aria-label={copy.heading} className="flex flex-col gap-2 border-t border-border pt-3">
      <h3 className="text-body-strong text-ink-strong">{copy.heading}</h3>
      {stops.total === 0 ? (
        <p className="text-caption text-muted-foreground">{copy.none}</p>
      ) : (
        <>
          <p className="text-caption text-muted-foreground">{copy.intro(stops.total)}</p>
          <ol className="flex flex-col gap-1.5">
            {stops.fields.map((f) => (
              <li key={f.field} className="flex items-baseline justify-between gap-3 text-body">
                <span className="min-w-0 truncate text-ink-strong">{copy.fields[f.field]}</span>
                <span className="flex shrink-0 items-baseline gap-3 tabular-nums">
                  <span className="text-caption text-muted-foreground">
                    {fmt.number(pct(f.count, stops.total))}%
                  </span>
                  <span className="font-medium text-ink-strong">{fmt.number(f.count)}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="text-caption text-muted-foreground">
            {copy.pinFilled(`${fmt.number(pct(stops.pinFilled, stops.total))}%`)}
          </p>
        </>
      )}
    </section>
  )
}
