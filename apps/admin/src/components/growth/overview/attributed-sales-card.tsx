'use client'

import type { MarketingKpi } from '@commerce/api'
import { Card } from '@commerce/ui/shadcn/card'
import { useState } from 'react'
import DeltaChip from '@/components/layout/delta-chip'
import PillTabs from '@/components/layout/pill-tabs'
import { growthHomeContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { formatDay } from '@/lib/analytics-range'
import GrowthTrendChart, { type TrendPoint } from '../growth-trend-chart'
import MetricLabel from '../metric-label'

type AttributedSalesCardProps = {
  attributed: MarketingKpi | undefined
  total: MarketingKpi | undefined
  days: string[]
  /** Attribution's full-width version: a taller chart with a daily / weekly switch. */
  detailed?: boolean
  /** Dated legend (Shopify's "1 Nov – 1 Dec 2026"); no dashed line when `previous` is null. */
  legend?: { current: string; previous: string | null }
}

type Grain = 'day' | 'week'
type Series = 'value' | 'before'

const LEGEND_BUTTON =
  'flex items-center gap-1.5 rounded-sm px-1 transition-opacity hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[pressed=false]:opacity-50'

/** Day-by-day values folded into 7-day buckets, labelled by each week's first day. */
function byWeek(days: string[], current: number[], before: number[]): TrendPoint[] {
  const out: TrendPoint[] = []
  for (let i = 0; i < days.length; i += 7) {
    let value = 0
    let previous = 0
    for (let j = i; j < Math.min(i + 7, days.length); j++) {
      value += current[j] ?? 0
      previous += before[j] ?? 0
    }
    out.push({ label: formatDay(days[i] ?? ''), value, before: previous })
  }
  return out
}

/** "Sales attributed to marketing": the amount, of total store sales, its change and the line against the period before. */
export default function AttributedSalesCard({
  attributed,
  total,
  days,
  detailed = false,
  legend,
}: AttributedSalesCardProps) {
  // Hooks
  const copy = useCopy(growthHomeContent.attributed)
  const fmt = useFormat()
  const [grain, setGrain] = useState<Grain>('day')
  /** Shopify's legend entries are buttons: each hides or shows its line. */
  const [hidden, setHidden] = useState<Series[]>([])

  // Event handlers
  const handleLegend = (key: Series) => {
    setHidden((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key]))
  }

  // Render logic
  const current = attributed?.series ?? []
  const before = attributed?.previousSeries ?? []
  const points: TrendPoint[] =
    detailed && grain === 'week'
      ? byWeek(days, current, before)
      : days.map((day, i) => ({
          label: formatDay(day),
          value: current[i] ?? 0,
          before: before[i] ?? 0,
        }))
  const delta = attributed?.delta ?? null

  return (
    <Card inset={5} gap={3} className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <MetricLabel help={copy.help} className="text-body-strong text-foreground">
          {copy.label}
        </MetricLabel>
        <div className="flex items-center gap-2">
          {detailed ? (
            <PillTabs
              variant="segmented"
              tabs={[
                { value: 'day', label: copy.daily },
                { value: 'week', label: copy.weekly },
              ]}
              value={grain}
              onChange={setGrain}
            />
          ) : null}
          <DeltaChip delta={delta === null ? null : delta * 100} size="kit" />
        </div>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-stat tabular-nums text-foreground">
          {fmt.moneyWhole(attributed?.value ?? 0)}
        </span>
        <span className="text-caption text-muted-foreground">
          {copy.ofTotal(fmt.moneyWhole(total?.value ?? 0))}
        </span>
      </p>
      <GrowthTrendChart
        points={points}
        series={[
          ...((legend && legend.previous === null) || hidden.includes('before')
            ? []
            : [
                {
                  key: 'before',
                  label: legend?.previous ?? copy.previous,
                  color: 'var(--muted-foreground)',
                  dashed: true,
                },
              ]),
          ...(hidden.includes('value')
            ? []
            : [{ key: 'value', label: legend?.current ?? copy.current, color: 'var(--chart-1)' }]),
        ]}
        formatValue={fmt.moneyCompact}
        emptyNote={copy.empty}
        className={detailed ? 'h-64' : 'h-44'}
      />
      {legend ? (
        <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
          <li>
            <button
              type="button"
              aria-pressed={!hidden.includes('value')}
              className={LEGEND_BUTTON}
              onClick={() => handleLegend('value')}
            >
              <span aria-hidden className="size-2 rounded-full bg-chart-1" />
              {legend.current}
            </button>
          </li>
          {legend.previous ? (
            <li>
              <button
                type="button"
                aria-pressed={!hidden.includes('before')}
                className={LEGEND_BUTTON}
                onClick={() => handleLegend('before')}
              >
                <span
                  aria-hidden
                  className="size-2 rounded-full border border-dashed border-muted-foreground"
                />
                {legend.previous}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </Card>
  )
}
