import type { Metadata } from 'next'
import AnalyticsOverviewPage from '@/components/analytics/analytics-overview'
import { apiRange, parseRange, toHomeRange } from '@/lib/analytics-range'
import { appRouter, call, serverContext } from '@/lib/api'
import type { SearchParams } from '@/lib/list-query'

export const metadata: Metadata = { title: 'Analytics' }

type Props = { searchParams: Promise<SearchParams> }

export default async function Page({ searchParams }: Props) {
  const range = parseRange(await searchParams)
  const context = await serverContext()
  const { from, to } = toHomeRange(range)
  const [overview, metrics] = await Promise.all([
    call(appRouter.analytics.overview, { range: apiRange(range) }, { context }),
    call(
      appRouter.dashboard.analytics,
      { from, to, compare: range.compare ?? 'previous' },
      { context },
    ),
  ])
  return <AnalyticsOverviewPage initialRange={range} initial={overview} initialMetrics={metrics} />
}
