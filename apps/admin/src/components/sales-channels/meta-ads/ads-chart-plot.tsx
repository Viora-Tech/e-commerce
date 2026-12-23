'use client'

import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@commerce/ui/shadcn/chart'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

type AdsChartPlotProps = {
  data: { label: string; sales: number; spend: number }[]
  salesLabel: string
  spendLabel: string
  /** Paise → "₹9k" on the axis and in the tooltip. */
  formatValue: (paise: number) => string
}

const AXIS_TICK = { fontSize: 12, fill: 'var(--muted-foreground)' }

/** Two bars a day: sales from ads (strong) beside ad spend with GST (muted), Figma 1428:25331. */
export default function AdsChartPlot({
  data,
  salesLabel,
  spendLabel,
  formatValue,
}: AdsChartPlotProps) {
  // Render logic
  const config = {
    sales: { label: salesLabel, color: 'var(--chart-1)' },
    spend: { label: spendLabel, color: 'var(--chart-5)' },
  } satisfies ChartConfig

  return (
    <ChartContainer config={config} className="aspect-auto size-full">
      <BarChart data={data} margin={{ left: 0, right: 12, top: 8, bottom: 0 }} barGap={2}>
        <CartesianGrid vertical={false} stroke="var(--border-soft)" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={12}
          tick={AXIS_TICK}
          minTickGap={24}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          width={56}
          tick={AXIS_TICK}
          tickFormatter={(v: number) => formatValue(v)}
        />
        <ChartTooltip
          cursor={{ fill: 'var(--muted)' }}
          content={
            <ChartTooltipContent
              formatter={(v, name) => (
                <span className="flex w-full items-center justify-between gap-3">
                  <span className="text-muted-foreground">
                    {name === 'spend' ? spendLabel : salesLabel}
                  </span>
                  <span className="font-bold tabular-nums">{formatValue(Number(v))}</span>
                </span>
              )}
            />
          }
        />
        <Bar
          dataKey="sales"
          fill="var(--chart-1)"
          radius={3}
          maxBarSize={16}
          isAnimationActive={false}
        />
        <Bar
          dataKey="spend"
          fill="var(--chart-5)"
          fillOpacity={0.6}
          radius={3}
          maxBarSize={16}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  )
}
