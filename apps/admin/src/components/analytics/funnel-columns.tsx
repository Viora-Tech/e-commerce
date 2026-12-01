'use client'

import type { AnalyticsOverview } from '@commerce/api'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy } from '@/hooks/use-copy'
import { formatRate } from '@/lib/analytics-range'
import { formatCompact } from '@/lib/money'

type FunnelColumnsProps = { steps: AnalyticsOverview['funnel'] }

/**
 * Shopify's "Conversion rate breakdown": four columns side by side (Sessions, Added to cart,
 * Reached checkout, Completed checkout), each with its share of sessions, its count and a bar
 * filling up from the bottom to that share.
 */
export default function FunnelColumns({ steps }: FunnelColumnsProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)

  // Render logic
  const sessions = steps[0]?.value ?? 0

  return (
    <ol className="grid flex-1 grid-cols-4 divide-x divide-border">
      {steps.map((step) => {
        const share = sessions > 0 ? Math.min(1, step.value / sessions) : 0
        return (
          <li key={step.id} className="flex min-w-0 flex-col gap-1 px-2 first:pl-0 last:pr-0">
            <span className="truncate text-caption text-muted-foreground">
              {copy.funnel[step.id]}
            </span>
            <span className="text-body-strong text-ink-strong tabular-nums">
              {formatRate(share)}
            </span>
            <span className="text-period text-muted-foreground tabular-nums">
              {formatCompact(step.value)}
            </span>
            <div className="mt-2 flex min-h-[6rem] flex-1 items-end">
              <div
                className="w-full rounded-t-sm bg-chart-2/40"
                style={{ height: `${Math.round(share * 100)}%` }}
              />
            </div>
          </li>
        )
      })}
    </ol>
  )
}
