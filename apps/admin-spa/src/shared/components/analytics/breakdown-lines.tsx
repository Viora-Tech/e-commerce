'use client'

import type { AnalyticsOverview } from '@commerce/api'
import { cn } from '@commerce/ui/lib/utils'
import DeltaChip, { percentDelta } from '@/components/layout/delta-chip'
import Link from '@/components/layout/link'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy } from '@/hooks/use-copy'
import { formatPaiseWhole } from '@/lib/money'

type BreakdownLinesProps = {
  breakdown: AnalyticsOverview['salesBreakdown']
  /** The report each line opens. */
  href: string
  comparing: boolean
}

/** Whole rupees; anything that rounds to nothing reads ₹0, never -₹0 (audit #50). */
function money(paise: number): string {
  return formatPaiseWhole(Math.round(paise / 100) === 0 ? 0 : paise)
}

/**
 * Shopify's "Total sales breakdown": every line a link in the accent colour, its figure on the
 * right and the change against the compared range (a dash when there is none), every other row
 * shaded.
 */
export default function BreakdownLines({ breakdown, href, comparing }: BreakdownLinesProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)

  // Render logic
  const before = new Map(breakdown.previous.map((l) => [l.key, l.paise]))

  return (
    <ul className="flex flex-col">
      {breakdown.current.map((line, i) => {
        const was = before.get(line.key) ?? 0
        const delta =
          comparing && (was !== 0 || line.paise !== 0) ? percentDelta(line.paise, was) : null
        return (
          <li
            key={line.key}
            className={cn(
              'flex h-9 items-center gap-3 rounded-md px-2 text-body',
              i % 2 === 1 && 'bg-muted/60',
            )}
          >
            <Link
              href={href}
              className={cn(
                'min-w-0 flex-1 truncate text-link hover:underline',
                line.subtotal && 'font-medium',
              )}
            >
              {copy.breakdownLines[line.key]}
            </Link>
            <span className="shrink-0 font-semibold text-ink-strong tabular-nums">
              {money(line.paise)}
            </span>
            <span className="flex w-16 shrink-0 justify-end text-muted-foreground">
              {delta === null ? '—' : <DeltaChip delta={delta} />}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
