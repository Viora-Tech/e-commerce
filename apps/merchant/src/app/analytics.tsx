import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'
import ErrorCard from '@/components/error-card'
import Eyebrow from '@/components/eyebrow'
import LivePill from '@/components/live-pill'
import MetricTile from '@/components/metric-tile'
import PageHeader from '@/components/page-header'
import SalesRangeCard from '@/components/sales-range-card'
import Screen from '@/components/screen'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import TopProductsCard from '@/components/top-products-card'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import { useRangeNumbers } from '@/hooks/use-analytics'
import {
  ANALYTICS_RANGES,
  type AnalyticsRange,
  changePercent,
  changePoints,
  salesBars,
} from '@/lib/analytics-range'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'

const percent = (value: number) => `${value}%`

/** Analytics (Figma V2): the admin's own sales numbers for a range, and what sold best. */
export default function AnalyticsScreen() {
  // Hooks
  const copy = useCopy(analyticsCopy, analyticsHi)
  const client = useQueryClient()
  const [range, setRange] = useState<AnalyticsRange>('7d')
  const numbers = useRangeNumbers(range)
  const [refreshing, setRefreshing] = useState(false)

  // Helpers
  const points = (n: string) => fill(copy.points, { n })

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([
      client.refetchQueries({ queryKey: ['dashboard', 'range'], type: 'active' }),
      client.refetchQueries({ queryKey: ['analytics'], type: 'active' }),
    ])
    setRefreshing(false)
  }

  // Render logic
  const data = numbers.data
  const m = data?.metrics
  const refused = isForbidden(numbers.error)

  return (
    <Screen
      withTabBar={false}
      header={<PageHeader back eyebrow={copy.eyebrows[range]} title={copy.title} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {refused ? (
        <ErrorCard message={copy.noAccess} />
      ) : (
        <>
          <LivePill />
          <SegmentedTabs
            options={ANALYTICS_RANGES.map((value) => ({ value, label: copy.ranges[value] }))}
            value={range}
            onChange={setRange}
          />
          {numbers.isPending ? <SkeletonRows rows={3} /> : null}
          {numbers.isError ? (
            <ErrorCard message={errorMessage(numbers.error)} onRetry={() => numbers.refetch()} />
          ) : null}
          {data && m ? (
            <View className={`gap-4 ${numbers.isPlaceholderData ? 'opacity-50' : ''}`}>
              <SalesRangeCard
                key={data.labels[0]}
                range={range}
                sales={m.sales}
                bars={salesBars(data.labels, m.sales.series, data.hourly)}
              />
              <View className="flex-row flex-wrap gap-2.5">
                <MetricTile
                  label={copy.orders}
                  value={m.orders.value}
                  format={count}
                  change={changePercent(m.orders.value, m.orders.previous)}
                />
                <MetricTile
                  label={copy.aov}
                  value={m.aov.value}
                  format={money}
                  change={changePercent(m.aov.value, m.aov.previous)}
                />
                <MetricTile
                  label={copy.visitors}
                  value={m.visitors.value}
                  format={count}
                  change={changePercent(m.visitors.value, m.visitors.previous)}
                />
                <MetricTile
                  label={copy.conversion}
                  value={m.conversion.value}
                  format={percent}
                  change={changePoints(m.conversion.value, m.conversion.previous)}
                  changeFormat={points}
                />
              </View>
            </View>
          ) : null}
          <Eyebrow>{copy.topProducts}</Eyebrow>
          <TopProductsCard range={range} />
        </>
      )}
    </Screen>
  )
}
