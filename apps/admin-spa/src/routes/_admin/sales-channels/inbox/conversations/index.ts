import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import InboxConversationsRoutePage from '@spa/pages/sales-channels-area/inbox-conversations-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/conversations/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/conversations/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(inboxSettingsQuery())),
  head: () => ({ meta: [{ title: 'Conversations' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxConversationsRoutePage,
})
