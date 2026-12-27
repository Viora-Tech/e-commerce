import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import InboxSettingsRoutePage from '@spa/pages/sales-channels-area/inbox-settings-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/settings/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/settings/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(inboxSettingsQuery())),
  head: () => ({ meta: [{ title: 'Inbox settings' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxSettingsRoutePage,
})
