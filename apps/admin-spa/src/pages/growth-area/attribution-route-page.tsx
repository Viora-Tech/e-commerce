import { attributionQuery } from '@spa/lib/growth-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import AttributionPage from '@/components/growth/attribution-page'

/** Attribution: the Next page's AttributionPage, unchanged. */
export default function AttributionRoutePage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(attributionQuery(search))

  // Render logic
  return (
    <AttributionPage
      initialRange={data.range}
      initial={data.overview}
      initialTraffic={data.traffic}
      initialView={data.view}
    />
  )
}
