'use client'

import { cn } from '@commerce/ui/lib/utils'
import ChartLoading from '@/components/layout/chart-loading'
import { lazyPart } from '@/lib/lazy-part'
import type { OverTimePoint } from './over-time-plot'

type OverTimeChartProps = {
  points: OverTimePoint[]
  /** The legend's names: this range's dates and the compared range's. */
  valueLabel: string
  beforeLabel: string | null
  formatTooltip: (value: number) => string
  formatTick: (value: number) => string
  /** The axis top when every value is 0. */
  emptyMax?: number
  /** The plot's height class (default `h-[12rem]`). */
  className?: string
}

/* recharts is large: it loads only where a chart is drawn. */
const OverTimePlot = lazyPart(() => import('./over-time-plot'), {
  ssr: false,
  loading: () => <ChartLoading />,
})

/** A dashboard line with Shopify's legend under it: a dot and the dates for each line. */
export default function OverTimeChart({
  points,
  valueLabel,
  beforeLabel,
  formatTooltip,
  formatTick,
  emptyMax,
  className,
}: OverTimeChartProps) {
  // Render logic
  return (
    <div className="flex flex-1 flex-col gap-2">
      <div className={cn('h-[12rem] w-full', className)}>
        <OverTimePlot
          points={points}
          valueLabel={valueLabel}
          beforeLabel={beforeLabel ?? ''}
          formatTooltip={formatTooltip}
          formatTick={formatTick}
          {...(emptyMax ? { emptyMax } : {})}
        />
      </div>
      <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-period text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-chart-1" />
          {valueLabel}
        </li>
        {beforeLabel ? (
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2 rounded-full bg-chart-2 opacity-60" />
            {beforeLabel}
          </li>
        ) : null}
      </ul>
    </div>
  )
}
