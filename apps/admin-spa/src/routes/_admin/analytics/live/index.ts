import { analyticsLiveQuery } from '@spa/lib/analytics-queries'
import LiveViewPage from '@spa/pages/analytics-area/live-view-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/analytics/live/loading'

export const Route = createFileRoute('/_admin/analytics/live/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(analyticsLiveQuery())),
  head: () => ({ meta: [{ title: 'Live view' }] }),
  pendingComponent: Pending,
  component: LiveViewPage,
})
