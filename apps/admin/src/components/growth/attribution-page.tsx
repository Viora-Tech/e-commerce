'use client'

import type { MarketingKpi, MarketingOverview } from '@commerce/api'
import { FileBarChart } from '@commerce/ui/icons'
import { useState } from 'react'
import AnalyticsRangeBar from '@/components/analytics/analytics-range-bar'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { growthOverviewContent } from '@/data/growth'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { type RangeState, rangeQuery } from '@/lib/analytics-range'
import { routes } from '@/lib/routes'
import AttributionModelMenu from './attribution-model-menu'
import AttributionTile from './attribution-tile'
import BestSourceCallout from './best-source-callout'
import FunnelCard from './funnel-card'
import OutcomesCard from './outcomes-card'
import AttributedSalesCard from './overview/attributed-sales-card'
import ChannelsChartCard from './overview/channels-chart-card'
import SessionsCard from './overview/sessions-card'
import TrafficTypeCard from './overview/traffic-type-card'
import { rangeLabels } from './range-labels'
import SourceOrChannelCard from './source-or-channel-card'
import TopCampaignsCard from './top-campaigns-card'
import { useOverviewRange } from './use-overview-range'

type AttributionPageProps = {
  initialRange: RangeState
  initial: MarketingOverview
}

/** Shopify's four tiles, in its order. */
const TILES = ['total_sales', 'orders', 'aov', 'sessions'] as const

/**
 * Growth → Attribution as Shopify's Performance view: the slim bar, the date and compare pills
 * with the attribution model on the right, Total sales / Orders / Average order value / Sessions,
 * then Top performing marketing channels and campaigns (each with View all). Our own cards
 * follow: attributed sales and sessions over time, traffic types, the visit-to-order funnel,
 * sales by source or channel and what marketing earned.
 */
export default function AttributionPage({ initialRange, initial }: AttributionPageProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent)
  const report = useCopy(growthOverviewContent)
  const fmt = useFormat()
  const [range, setRange] = useState(initialRange)
  const { data, loading, failed, retry } = useOverviewRange(range, initialRange, initial)

  // Helpers
  const kpi = (id: MarketingKpi['id']) => data.kpis.find((k) => k.id === id)
  const tileValue = (id: (typeof TILES)[number], value: number) => {
    if (id === 'sessions' || id === 'orders') return fmt.number(value)
    return fmt.moneyWhole(value)
  }

  // Event handlers
  const handleRange = (next: RangeState) => {
    setRange(next)
    window.history.replaceState(null, '', `${routes.growth.attribution()}${rangeQuery(next)}`)
  }

  // Render logic
  const o = data.outcomes
  const bestRow = data.sources.find((r) => r.source === data.bestSource) ?? null
  const comparing = (range.compare ?? 'previous') !== 'none'

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: copy.title, href: routes.growth.attribution(), icon: FileBarChart }}
      />
      <AnalyticsRangeBar value={range} onChange={handleRange} actions={<AttributionModelMenu />} />
      {failed === 'no-access' ? (
        <PageState kind="no-access" />
      ) : failed ? (
        <PageState kind="error" heading={copy.loadFailed} onRetry={retry} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {TILES.map((id) => {
              const k = kpi(id)
              return (
                <AttributionTile
                  key={id}
                  label={copy.tiles[id].label}
                  help={copy.tiles[id].help}
                  value={k ? tileValue(id, k.value) : '—'}
                  delta={comparing ? (k?.delta ?? null) : null}
                  series={k?.series ?? []}
                  previousSeries={comparing ? k?.previousSeries : undefined}
                  loading={loading}
                />
              )
            })}
          </div>
          <ChannelsChartCard
            channels={data.channels}
            detailed
            viewAllHref={routes.analytics.report('sales-by-channel')}
          />
          <TopCampaignsCard rows={data.campaigns} viewAllHref={routes.growth.campaigns()} />
          <AttributedSalesCard
            attributed={kpi('attributed_sales')}
            total={kpi('total_sales')}
            days={data.range.days}
            legend={rangeLabels(range, fmt)}
            detailed
          />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <SessionsCard sessions={kpi('sessions')} days={data.range.days} detailed />
            <TrafficTypeCard counts={data.trafficTypes} />
          </div>
          <FunnelCard funnel={data.funnel} />
          <SourceOrChannelCard
            sources={data.sources}
            channels={data.channels}
            campaigns={data.campaigns}
          />
          {bestRow ? (
            <div className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
              <OutcomesCard outcomes={o} />
              <BestSourceCallout source={bestRow} />
            </div>
          ) : (
            <OutcomesCard outcomes={o} />
          )}
          <p className="text-caption text-muted-foreground">
            {report.outcomes.summary(
              fmt.money(o.earnedPaise),
              report.outcomes.periods[data.range.key] ?? report.outcomes.periods.custom ?? '',
            )}
          </p>
        </>
      )}
    </PageBody>
  )
}
