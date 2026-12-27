import { analyticsLiveQuery } from '@spa/lib/analytics-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import LiveView from '@/components/analytics/live-view'

/** Live view: the Next page's LiveView, unchanged. */
export default function LiveViewPage() {
  // Hooks
  const { data } = useSuspenseQuery(analyticsLiveQuery())

  // Render logic
  return <LiveView initial={data.live} globe={data.globe} today={data.today} />
}
