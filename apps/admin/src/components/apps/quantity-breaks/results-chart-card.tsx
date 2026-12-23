'use client'

import type { DealTestDay } from '@commerce/core/quantity-breaks'
import OverTimePlot from '@/components/analytics/over-time-plot'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatPaise, formatPaiseWhole } from '@/lib/money'

type ResultsChartCardProps = { days: DealTestDay[] }

/** Revenue per visitor by day (Figma 1429:11163): B solid, A dashed, running totals. */
export default function ResultsChartCard({ days }: ResultsChartCardProps) {
  // Hooks
  const { results: copy } = useCopy(quantityBreaksExtrasContent)
  const locale = useLocale()

  // Render logic
  const points = days.map((d) => ({
    label: new Date(`${d.day}T00:00:00Z`).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }),
    value: d.b,
    before: d.a,
  }))
  return (
    <DataCard title={copy.chartTitle} subtitle={copy.chartSubtitle}>
      {points.length === 0 ? (
        <p className="text-body text-muted-foreground">{copy.chartEmpty}</p>
      ) : (
        <div className="h-64 w-full">
          <OverTimePlot
            points={points}
            valueLabel={copy.versionB}
            beforeLabel={copy.versionA}
            formatTooltip={(v) => formatPaise(v)}
            formatTick={(v) => formatPaiseWhole(v, locale)}
            emptyMax={10_000}
          />
        </div>
      )}
    </DataCard>
  )
}
