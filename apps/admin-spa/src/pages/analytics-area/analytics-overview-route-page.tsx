import { analyticsOverviewQuery } from '@spa/lib/analytics-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import AnalyticsOverviewPage from '@/components/analytics/analytics-overview'

/** Analytics: the Next page's overview, unchanged; the range picker keeps the address itself. */
export default function AnalyticsOverviewRoutePage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(analyticsOverviewQuery(search))

  // Render logic
  return (
    <AnalyticsOverviewPage
      initialRange={data.range}
      initial={data.overview}
      initialMetrics={data.metrics}
    />
  )
}
