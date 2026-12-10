'use client'

import { emiShowsFrom } from '@commerce/plugin-emi/explain'
import type { EmiWidgetSettings } from '@commerce/plugin-emi/offer'
import { CircleAlert, CircleCheck } from '@commerce/ui/icons'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { formatPaise } from '@/lib/money'

type ShowsFromListProps = {
  settings: EmiWidgetSettings
}

/** One rupee less than a price: the dearest product that still shows nothing. */
const RUPEE = 100

/**
 * "One clear minimum" (owner, 10 Dec 2026): each gateway turned on, with the product price it
 * really starts at (the higher of the lowest product price and its own lowest order amount), and
 * a plain note when its own amount is higher, so a ₹2,999 product with no card EMI is explained.
 */
export default function ShowsFromList({ settings }: ShowsFromListProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  const s = copy.showsFrom
  const rows = emiShowsFrom(settings)
  if (rows.length === 0) return <p className="text-caption text-muted-foreground">{s.none}</p>

  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map(({ id, fromPaise, raised }) => {
        const name = copy[id].name
        const from = formatPaise(fromPaise)
        return (
          <li key={id} className="flex items-start gap-2 text-caption">
            {raised ? (
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            ) : (
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            )}
            <span className={raised ? 'text-ink-strong' : 'text-muted-foreground'}>
              {raised
                ? s.raised(
                    name,
                    from,
                    formatPaise(settings.minPricePaise),
                    formatPaise(fromPaise - RUPEE),
                  )
                : s.row(name, from)}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
