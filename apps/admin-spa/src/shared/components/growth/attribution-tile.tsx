'use client'

import { cn } from '@commerce/ui/lib/utils'
import { DASH_CARD } from '@/components/analytics/analytics-styles'
import DeltaChip from '@/components/layout/delta-chip'
import { lazyPart } from '@/lib/lazy-part'
import MetricLabel from './metric-label'

type AttributionTileProps = {
  label: string
  /** The definition behind the dotted underline. */
  help: string
  /** Already formatted; "—" when there is nothing to show. */
  value: string
  /** Change against the compared range, 0 to 1 (null: no comparison). */
  delta: number | null
  series: number[]
  previousSeries?: number[] | undefined
  loading?: boolean
}

/* recharts is large: it loads only where a line is drawn. */
const OverTimePlot = lazyPart(() => import('@/components/analytics/over-time-plot'), {
  ssr: false,
})

/**
 * One of the four small cards across the top of Shopify's Attribution page: the metric's name
 * with its definition on hover, the figure and its change, and a sparkline on the right.
 */
export default function AttributionTile({
  label,
  help,
  value,
  delta,
  series,
  previousSeries,
  loading,
}: AttributionTileProps) {
  // Render logic
  const points = series.map((v, i) => ({
    label: String(i),
    value: v,
    before: previousSeries?.[i] ?? null,
  }))
  const drawn = points.some((p) => p.value !== 0 || (p.before ?? 0) !== 0)

  return (
    <div
      aria-busy={loading || undefined}
      className={cn(
        DASH_CARD,
        'flex-row items-end justify-between gap-3 py-3 transition-opacity duration-150',
        loading && 'opacity-60',
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <MetricLabel help={help} className="text-body-strong text-foreground">
          {label}
        </MetricLabel>
        <span className="flex items-baseline gap-2">
          <span className="text-body-strong text-ink-strong tabular-nums">{value}</span>
          {delta === null ? null : <DeltaChip delta={Math.round(delta * 1000) / 10} />}
        </span>
      </div>
      <div className="h-8 w-20 shrink-0" aria-hidden="true">
        {drawn ? (
          <OverTimePlot
            spark
            points={points}
            valueLabel={label}
            beforeLabel=""
            formatTooltip={String}
            formatTick={String}
          />
        ) : (
          <div className="mt-6 h-px w-full bg-chart-1/40" />
        )}
      </div>
    </div>
  )
}
