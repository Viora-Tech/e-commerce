'use client'

import type { HomeMetricFigures } from '@commerce/api'
import type { HomeMetric } from '@commerce/core/home-metrics'
import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import { formatMetric, METRIC_META, metricChange } from '@/components/home/analytics/metric-meta'
import MetricPicker from '@/components/home/analytics/metric-picker'
import DeltaChip from '@/components/layout/delta-chip'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { homePageContent } from '@/data/home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { lazyPart } from '@/lib/lazy-part'
import { DASH_CARD, DASH_TITLE } from './analytics-styles'

type MetricCardProps = {
  metric: HomeMetric
  figures: HomeMetricFigures | undefined
  /** Customize mode: the title opens the metric picker. */
  customizing: boolean
  onPick: (metric: HomeMetric) => void
  loading?: boolean
}

/* recharts is large: it loads only where a line is drawn. */
const OverTimePlot = lazyPart(() => import('./over-time-plot'), { ssr: false })

/**
 * One of the four small cards across the top of Shopify's analytics dashboard: the metric's
 * name, its figure and change, and a sparkline (this range, the compared one behind it).
 * In Customize mode the name opens the same metric list Home's tiles use.
 */
export default function MetricCard({
  metric,
  figures,
  customizing,
  onPick,
  loading,
}: MetricCardProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)
  const home = useCopy(homePageContent)
  const fmt = useFormat()
  const [open, setOpen] = useState(false)

  // Event handlers
  const handlePick = (next: HomeMetric) => {
    onPick(next)
    setOpen(false)
  }

  // Render logic
  const title = home.sales.metrics[metric]
  const value = figures ? formatMetric(fmt, metric, figures.value) : '—'
  const change = figures ? metricChange(metric, figures.value, figures.previous) : null
  const points = (figures?.series ?? []).map((v, i) => ({
    label: String(i),
    value: v,
    before: figures?.previousSeries?.[i] ?? null,
  }))
  const drawn = points.some((p) => (p.value ?? 0) !== 0 || (p.before ?? 0) !== 0)

  return (
    <div
      aria-busy={loading || undefined}
      className={cn(
        DASH_CARD,
        'flex-row items-end justify-between gap-3 py-3 transition-opacity duration-150',
        loading && 'opacity-60',
        customizing && 'ring-2 ring-ring/40',
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        {customizing ? (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              aria-label={copy.swapMetric(title)}
              className={cn(DASH_TITLE, 'inline-flex items-center gap-1 text-left')}
            >
              {title}
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-0">
              <MetricPicker current={metric} onPick={handlePick} onClose={() => setOpen(false)} />
            </PopoverContent>
          </Popover>
        ) : (
          <span className={DASH_TITLE}>{title}</span>
        )}
        <span className="flex items-baseline gap-2">
          <span className="text-body-strong text-ink-strong tabular-nums">{value}</span>
          {change !== null && figures?.previous !== null ? (
            <DeltaChip delta={change} invert={METRIC_META[metric].lowerIsBetter} />
          ) : null}
        </span>
      </div>
      <div className="h-8 w-20 shrink-0" aria-hidden="true">
        {drawn ? (
          <OverTimePlot
            spark
            points={points}
            valueLabel={title}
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
