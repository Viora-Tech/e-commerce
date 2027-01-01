'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { lazyPart } from '@/lib/lazy-part'
import { DASH_CARD, DASH_TITLE, LIVE_GLASS } from './analytics-styles'

type LiveStatCardProps = {
  title: string
  help: string
  value: string
  /** The line under the figure (visitors per minute, sales per hour); flat when empty. */
  series: number[]
}

/* recharts is large: it loads only where a line is drawn. */
const OverTimePlot = lazyPart(() => import('./over-time-plot'), { ssr: false })

/** One of the four small cards on top of Shopify's Live View panel: name, figure and a sparkline. */
export default function LiveStatCard({ title, help, value, series }: LiveStatCardProps) {
  // Render logic
  const points = series.map((v, i) => ({ label: String(i), value: v, before: null }))
  const drawn = series.some((v) => v !== 0)

  return (
    <div className={cn(DASH_CARD, LIVE_GLASS, 'flex-row items-end justify-between gap-2 py-3')}>
      <div className="flex min-w-0 flex-col gap-1">
        <Tooltip>
          <TooltipTrigger render={<span className={`${DASH_TITLE} max-w-full truncate`} />}>
            {title}
          </TooltipTrigger>
          <TooltipContent side="top" align="start" className="max-w-[16rem]">
            {help}
          </TooltipContent>
        </Tooltip>
        <span className="text-body-strong text-ink-strong tabular-nums">{value}</span>
      </div>
      <div className="h-7 w-12 shrink-0" aria-hidden="true">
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
          <div className="mt-5 h-px w-full bg-chart-1/40" />
        )}
      </div>
    </div>
  )
}
