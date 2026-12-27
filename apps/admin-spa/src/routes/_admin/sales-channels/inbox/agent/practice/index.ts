import { inboxTrainingQuery } from '@spa/lib/sales-channels-queries'
import InboxPracticeRoutePage from '@spa/pages/sales-channels-area/inbox-practice-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/agent/practice/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/agent/practice/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(inboxTrainingQuery())),
  head: () => ({ meta: [{ title: 'Practice scenarios' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxPracticeRoutePage,
})
