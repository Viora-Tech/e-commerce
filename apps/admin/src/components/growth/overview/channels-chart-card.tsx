'use client'

import type { ChannelRow } from '@commerce/api'
import { TRAFFIC_TYPES, type TrafficType, trafficType } from '@commerce/core/marketing'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import ChartLoading from '@/components/layout/chart-loading'
import Link from '@/components/layout/link'
import { CHANNEL_LABELS } from '@/data/growth'
import { growthAttributionContent, growthHomeContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { lazyPart } from '@/lib/lazy-part'
import MetricLabel from '../metric-label'

type ChannelsChartCardProps = {
  channels: ChannelRow[]
  /** Shopify's "View all": the full channel report. */
  viewAllHref: string
}

/** Shopify lists the top 10 channels by total sales. */
const SHOWN = 10

/** Each traffic type's colour, as on Growth's "Sessions by traffic type". */
const COLOURS: Record<TrafficType, string> = {
  direct: 'var(--chart-1)',
  paid: 'var(--chart-2)',
  organic: 'var(--chart-3)',
  unknown: 'var(--chart-4)',
}
const DOTS: Record<TrafficType, string> = {
  direct: 'bg-chart-1',
  paid: 'bg-chart-2',
  organic: 'bg-chart-3',
  unknown: 'bg-chart-4',
}

/* recharts is large: it loads only where a chart is drawn. */
const ChannelsChartPlot = lazyPart(() => import('./channels-chart-plot'), {
  ssr: false,
  loading: () => <ChartLoading />,
})

/**
 * Shopify Attribution's "Top performing marketing channels": the top 10 channels by total sales
 * as bars coloured by traffic type, a one-line insight over them and View all on the heading.
 * With nothing in the range: Shopify's "No data for this date range" in the same tall card.
 */
export default function ChannelsChartCard({ channels, viewAllHref }: ChannelsChartCardProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent)
  const types = useCopy(growthHomeContent.traffic.types)
  const fmt = useFormat()

  // Render logic
  const top = channels
    .filter((c) => c.salesPaise > 0)
    .sort((a, b) => b.salesPaise - a.salesPaise)
    .slice(0, SHOWN)
  const lead = top[0]
  const total = top.reduce((n, c) => n + c.salesPaise, 0)
  const shown = TRAFFIC_TYPES.filter((t) => top.some((c) => trafficType(c.channel) === t))

  return (
    <Card inset={5} gap={3} className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>
          <MetricLabel help={copy.channels.help} className="text-body-strong text-foreground">
            {copy.channels.title}
          </MetricLabel>
        </h2>
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={viewAllHref} />}>
          {copy.viewAll}
        </Button>
      </div>
      {lead ? (
        <>
          <p className="text-body text-muted-foreground">
            {copy.channels.insight(
              CHANNEL_LABELS[lead.channel],
              fmt.moneyWhole(lead.salesPaise),
              `${Math.round((lead.salesPaise / total) * 100)}%`,
            )}
          </p>
          <div className="relative h-72 w-full">
            <ChannelsChartPlot
              points={top.map((c) => ({
                label: CHANNEL_LABELS[c.channel],
                value: c.salesPaise,
                color: COLOURS[trafficType(c.channel)],
              }))}
              label={copy.tiles.total_sales.label}
              format={fmt.moneyCompact}
            />
          </div>
          <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
            {shown.map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <span aria-hidden className={`size-2 rounded-full ${DOTS[t]}`} />
                {types[t]}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="flex h-72 items-center justify-center text-body text-muted-foreground">
          {copy.noData}
        </p>
      )}
    </Card>
  )
}
