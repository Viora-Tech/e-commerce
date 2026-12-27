import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import InboxQuickRepliesRoutePage from '@spa/pages/sales-channels-area/inbox-quick-replies-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/quick-replies/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/quick-replies/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(inboxSettingsQuery())),
  head: () => ({ meta: [{ title: 'Quick replies' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxQuickRepliesRoutePage,
})
