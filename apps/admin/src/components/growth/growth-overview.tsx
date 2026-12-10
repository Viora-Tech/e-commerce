'use client'

import type { CampaignPerformanceRow, MarketingOverview } from '@commerce/api'
import type { GrowthRecommendation } from '@commerce/core/marketing'
import { TrendingUp } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { RANGE_PILL } from '@/components/analytics/analytics-styles'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import DateRangePicker from '@/components/layout/date-range-picker'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'
import { growthHomeContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { fromHomeRange, type RangeState, rangeQuery, toHomeRange } from '@/lib/analytics-range'
import type { api } from '@/lib/api-client'
import type { HomeRange } from '@/lib/home-range'
import { routes } from '@/lib/routes'
import AttributedSalesCard from './overview/attributed-sales-card'
import AutopilotHero from './overview/autopilot-hero'
import AutopilotStrip from './overview/autopilot-strip'
import GoogleSearchCard from './overview/google-search-card'
import RecentCampaignsCard from './overview/recent-campaigns-card'
import TopSourceCards from './overview/top-source-cards'
import TrafficTypeCard from './overview/traffic-type-card'
import { rangeLabels } from './range-labels'
import RecommendationsCard from './recommendations-card'
import { useOverviewRange } from './use-overview-range'

type GrowthOverviewPageProps = {
  initialRange: RangeState
  initial: MarketingOverview
  recommendations: GrowthRecommendation[]
  campaigns: CampaignPerformanceRow[]
  /** Google Search Console's numbers for the Google Search card (#1022). */
  search: Awaited<ReturnType<typeof api.marketing.searchSummary>>
  autopilot: { enabled: boolean; waiting: number }
}

/**
 * Growth, laid out as Shopify's: the slim "Growth" bar, the Autopilot hero, "Marketing
 * performance" with its date pill and View details (sales attributed to marketing over time, then
 * sessions by traffic type beside the top sources), Campaign Autopilot and Recent campaigns. Our
 * own Recommendations and Google Search cards follow.
 */
export default function GrowthOverviewPage({
  initialRange,
  initial,
  recommendations,
  campaigns,
  search,
  autopilot,
}: GrowthOverviewPageProps) {
  // Hooks
  const copy = useCopy(growthHomeContent)
  const fmt = useFormat()
  const [range, setRange] = useState(initialRange)
  const { data, loading, failed, retry } = useOverviewRange(range, initialRange, initial)

  // Helpers
  const kpi = (id: string) => data.kpis.find((k) => k.id === id)

  // Event handlers
  const handleRange = (picked: HomeRange) => {
    const next = fromHomeRange(picked, range.compare)
    setRange(next)
    window.history.replaceState(null, '', `${routes.growth.home()}${rangeQuery(next)}`)
  }

  // Render logic
  const attribution = `${routes.growth.attribution()}${rangeQuery(range)}`

  return (
    <PageBody>
      <AnalyticsTopBar
        section={{ label: copy.title, href: routes.growth.home(), icon: TrendingUp }}
      />
      <AutopilotHero enabled={autopilot.enabled} waiting={autopilot.waiting} />
      <section className="flex flex-col gap-3" aria-busy={loading || undefined}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-body-strong text-foreground">{copy.performance.title}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <DateRangePicker
              range={toHomeRange(range)}
              onApply={handleRange}
              className={RANGE_PILL}
            />
            <Button
              variant="ghost"
              size="sm"
              render={<Link href={attribution} />}
              nativeButton={false}
            >
              {copy.performance.viewDetails}
            </Button>
          </div>
        </div>
        {failed === 'no-access' ? (
          <PageState kind="no-access" />
        ) : failed ? (
          <PageState kind="error" heading={copy.performance.loadFailed} onRetry={retry} />
        ) : (
          <>
            <AttributedSalesCard
              attributed={kpi('attributed_sales')}
              total={kpi('total_sales')}
              days={data.range.days}
              legend={rangeLabels(range, fmt)}
            />
            <TopSourceCards
              sources={data.sources}
              leading={<TrafficTypeCard counts={data.trafficTypes} />}
            />
          </>
        )}
      </section>
      <AutopilotStrip enabled={autopilot.enabled} waiting={autopilot.waiting} />
      <RecentCampaignsCard rows={campaigns} />
      <RecommendationsCard initial={recommendations} />
      <GoogleSearchCard summary={search} />
    </PageBody>
  )
}
