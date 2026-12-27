import { agenticKnowledgeQuery } from '@spa/lib/sales-channels-queries'
import AgenticKnowledgeRoutePage from '@spa/pages/sales-channels-area/agentic-knowledge-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/agentic/knowledge/loading'

export const Route = createFileRoute('/_admin/sales-channels/agentic/knowledge/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(agenticKnowledgeQuery())),
  head: () => ({ meta: [{ title: 'Knowledge base' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: AgenticKnowledgeRoutePage,
})
