import { growthOverviewQuery } from '@spa/lib/growth-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import GrowthOverviewPage from '@/components/growth/growth-overview'

/** Growth: the Next page's overview, unchanged; the range picker keeps the address itself. */
export default function GrowthOverviewRoutePage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(growthOverviewQuery(search))

  // Render logic
  return (
    <GrowthOverviewPage
      initialRange={data.range}
      initial={data.overview}
      recommendations={data.recommendations}
      campaigns={data.campaigns}
      search={data.search}
      autopilot={{
        enabled: data.autopilot.settings.enabled,
        waiting: data.autopilot.proposals.filter((p) => p.status === 'proposed').length,
      }}
    />
  )
}
