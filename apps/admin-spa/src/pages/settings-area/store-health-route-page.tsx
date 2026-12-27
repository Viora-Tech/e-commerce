import { storeHealthQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import StoreHealthPage from '@/components/store-health/store-health-page'

/** Settings › Store health: the first check from the loader; the page can run it again. */
export default function StoreHealthRoutePage() {
  // Hooks
  const { data: report } = useSuspenseQuery(storeHealthQuery())

  // Render logic
  return <StoreHealthPage initial={report} />
}
