import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import InboxKnowledgeRoutePage from '@spa/pages/sales-channels-area/inbox-knowledge-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/knowledge/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/knowledge/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(inboxSettingsQuery())),
  head: () => ({ meta: [{ title: 'Knowledge base' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxKnowledgeRoutePage,
})
