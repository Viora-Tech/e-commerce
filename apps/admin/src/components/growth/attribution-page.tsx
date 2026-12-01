'use client'

import type { MarketingKpi, MarketingOverview } from '@commerce/api'
import type { TrafficFilter } from '@commerce/core/marketing'
import { TrendingUp } from '@commerce/ui/icons'
import { useState } from 'react'
import AnalyticsRangeBar from '@/components/analytics/analytics-range-bar'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { growthAttributionContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { type RangeState, rangeQuery } from '@/lib/analytics-range'
import { routes } from '@/lib/routes'
import AttributionModelMenu from './attribution-model-menu'
import AttributionMore from './attribution-more'
import AttributionTile from './attribution-tile'
import AttributionTrafficMenu from './attribution-traffic-menu'
import AttributionViewMenu from './attribution-view-menu'
import ChannelsChartCard from './overview/channels-chart-card'
import PathToPurchaseView from './path-to-purchase-view'
import TopCampaignsCard from './top-campaigns-card'
import { useOverviewRange } from './use-overview-range'

type View = 'performance' | 'path'

type AttributionPageProps = {
  initialRange: RangeState
  initial: MarketingOverview
  /** The traffic pill the server read (`?traffic=`); Shopify's default is Marketing traffic. */
  initialTraffic: TrafficFilter
  /** `?view=path` opens Path to purchase. */
  initialView: View
}

/** Shopify's four tiles, in its order. */
const TILES = ['total_sales', 'orders', 'aov', 'sessions'] as const

/** The page's address for a range, traffic pill and view, defaults left out. */
function pageUrl(range: RangeState, traffic: TrafficFilter, view: View): string {
  const base = rangeQuery(range)
  const extra = [
    traffic !== 'marketing' ? `traffic=${traffic}` : null,
    view === 'path' ? 'view=path' : null,
  ].filter(Boolean)
  const query = extra.length > 0 ? `${base ? `${base}&` : '?'}${extra.join('&')}` : base
  return `${routes.growth.attribution()}${query}`
}

/**
 * Growth → Attribution as Shopify's: the slim bar ("‹" to Growth, the title and the
 * Performance / Path to purchase switch), the date and compare pills with the attribution model
 * and traffic pills on the right, Total sales / Orders / Average order value / Sessions, then Top
 * performing marketing channels and campaigns. Our own reports sit folded under them.
 */
export default function AttributionPage({
  initialRange,
  initial,
  initialTraffic,
  initialView,
}: AttributionPageProps) {
  // Hooks
  const copy = useCopy(growthAttributionContent)
  const fmt = useFormat()
  const [range, setRange] = useState(initialRange)
  const [traffic, setTraffic] = useState(initialTraffic)
  const [view, setView] = useState(initialView)
  const { data, loading, failed, retry } = useOverviewRange(
    range,
    initialRange,
    initial,
    traffic,
    initialTraffic,
  )

  // Helpers
  const kpi = (id: MarketingKpi['id']) => data.kpis.find((k) => k.id === id)
  const tileValue = (id: (typeof TILES)[number], value: number) => {
    if (id === 'sessions' || id === 'orders') return fmt.number(value)
    if (id === 'aov' && value === 0) return '-'
    return fmt.moneyWhole(value)
  }

  // Event handlers
  const handleRange = (next: RangeState) => {
    setRange(next)
    window.history.replaceState(null, '', pageUrl(next, traffic, view))
  }

  const handleTraffic = (next: TrafficFilter) => {
    setTraffic(next)
    window.history.replaceState(null, '', pageUrl(range, next, view))
  }

  const handleView = (next: View) => {
    setView(next)
    window.history.replaceState(null, '', pageUrl(range, traffic, next))
  }

  // Render logic
  const comparing = (range.compare ?? 'previous') !== 'none'

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: copy.title, href: routes.growth.attribution(), icon: TrendingUp }}
        back={routes.growth.home()}
        after={<AttributionViewMenu value={view} onChange={handleView} />}
      />
      <AnalyticsRangeBar
        value={range}
        onChange={handleRange}
        actions={
          view === 'performance' ? (
            <>
              <AttributionModelMenu />
              <AttributionTrafficMenu value={traffic} onChange={handleTraffic} />
            </>
          ) : null
        }
      />
      {view === 'path' ? (
        <PathToPurchaseView />
      ) : failed === 'no-access' ? (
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
                  value={k ? tileValue(id, k.value) : '-'}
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
            viewAllHref={routes.analytics.report('sales-by-channel')}
          />
          <TopCampaignsCard rows={data.campaigns} viewAllHref={routes.growth.campaigns()} />
          <AttributionMore data={data} />
        </>
      )}
    </PageBody>
  )
}
