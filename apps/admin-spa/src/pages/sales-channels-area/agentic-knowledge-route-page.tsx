import { agenticKnowledgeQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import KnowledgePage from '@/components/sales-channels/knowledge-page'
import { failed } from '@/components/sales-channels/server-read'
import ChannelReadFailed from './channel-read-failed'

/** Agentic knowledge base: the Next page's KnowledgePage, unchanged. */
export default function AgenticKnowledgeRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(agenticKnowledgeQuery())

  // Early returns
  if (failed(data)) return <ChannelReadFailed failure={data} />

  // Render logic
  return <KnowledgePage data={data} />
}
