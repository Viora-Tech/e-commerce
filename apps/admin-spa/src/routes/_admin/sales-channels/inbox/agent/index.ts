import { inboxAgentQuery } from '@spa/lib/sales-channels-queries'
import InboxAgentRoutePage from '@spa/pages/sales-channels-area/inbox-agent-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/agent/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/agent/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(inboxAgentQuery())),
  head: () => ({ meta: [{ title: 'Agent' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxAgentRoutePage,
})
