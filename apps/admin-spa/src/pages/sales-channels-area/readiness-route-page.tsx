import { readinessQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import ReadinessPage from '@/components/sales-channels/readiness-page'
import { failed } from '@/components/sales-channels/server-read'
import ChannelReadFailed from './channel-read-failed'

/** Catalog readiness: the Next page's ReadinessPage, unchanged. */
export default function ReadinessRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(readinessQuery())

  // Early returns
  if (failed(data.report)) return <ChannelReadFailed failure={data.report} />

  // Render logic
  return <ReadinessPage report={data.report} aiBulk={data.aiBulk} />
}
