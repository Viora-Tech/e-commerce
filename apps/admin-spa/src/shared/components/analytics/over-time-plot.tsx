'use client'

import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@commerce/ui/shadcn/chart'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

export type OverTimePoint = { label: string; value: number | null; before: number | null }

type OverTimePlotProps = {
  points: OverTimePoint[]
  valueLabel: string
  beforeLabel: string
  formatTooltip: (value: number) => string
  formatTick: (value: number) => string
  /** The axis top when every value is 0 (₹10 in paise, 10 for counts), as Shopify draws it. */
  emptyMax?: number
  /** Bars-less "Sparkline" use: no axes, no grid, no tooltip (the metric cards). */
  spark?: boolean
}

const AXIS_TICK = { fill: 'var(--muted-foreground)', fontSize: 11 }

/**
 * Shopify's over-time line: this range in the chart blue, the compared range in a lighter tint
 * behind it, a horizontal grid, small axis labels and a dark tooltip with both values.
 */
export default function OverTimePlot({
  points,
  valueLabel,
  beforeLabel,
  formatTooltip,
  formatTick,
  emptyMax = 10,
  spark,
}: OverTimePlotProps) {
  // Render logic
  const config = {
    value: { label: valueLabel, color: 'var(--chart-1)' },
    before: { label: beforeLabel, color: 'var(--chart-2)' },
  } satisfies ChartConfig
  const hasBefore = points.some((p) => p.before !== null)

  return (
    <ChartContainer config={config} className="aspect-auto size-full">
      <LineChart
        data={points}
        margin={spark ? { left: 2, right: 2, top: 2, bottom: 2 } : { left: 0, right: 8, top: 8 }}
      >
        {spark ? null : (
          <>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.6} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tick={AXIS_TICK}
              tickMargin={8}
              minTickGap={32}
            />
            <YAxis
              width={48}
              domain={[0, (max: number) => (max > 0 ? max : emptyMax)]}
              tickCount={3}
              tickLine={false}
              axisLine={false}
              tick={AXIS_TICK}
              tickFormatter={formatTick}
            />
            <ChartTooltip
              cursor={{ stroke: 'var(--border)' }}
              content={
                <ChartTooltipContent
                  formatter={(v, name) => (
                    <span className="flex w-full items-center justify-between gap-3">
                      <span className="text-muted-foreground">
                        {name === 'before' ? beforeLabel : valueLabel}
                      </span>
                      <span className="font-bold tabular-nums">{formatTooltip(Number(v))}</span>
                    </span>
                  )}
                />
              }
            />
          </>
        )}
        {hasBefore ? (
          <Line
            dataKey="before"
            type="monotone"
            stroke="var(--chart-2)"
            strokeOpacity={0.55}
            strokeDasharray={spark ? undefined : '4 4'}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        ) : null}
        <Line
          dataKey="value"
          type="monotone"
          stroke="var(--chart-1)"
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
          connectNulls={false}
        />
      </LineChart>
    </ChartContainer>
  )
}
