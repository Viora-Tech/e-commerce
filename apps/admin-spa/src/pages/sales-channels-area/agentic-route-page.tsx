import { agenticQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import AgenticOverviewPage from '@/components/sales-channels/agentic-overview'
import { failed } from '@/components/sales-channels/server-read'
import ChannelReadFailed from './channel-read-failed'

/** Agentic sales: the Next page's overview, unchanged. */
export default function AgenticRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(agenticQuery())

  // Early returns
  if (failed(data.data)) return <ChannelReadFailed failure={data.data} />

  // Render logic
  return <AgenticOverviewPage data={data.data} knowledge={data.knowledge} />
}
