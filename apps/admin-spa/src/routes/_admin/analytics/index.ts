import { analyticsOverviewQuery } from '@spa/lib/analytics-queries'
import AnalyticsOverviewRoutePage from '@spa/pages/analytics-area/analytics-overview-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/analytics/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/analytics/')({
  // Read once for the address the page opened on; the range picker fetches its own numbers.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(analyticsOverviewQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Analytics' }] }),
  pendingComponent: Pending,
  component: AnalyticsOverviewRoutePage,
})
