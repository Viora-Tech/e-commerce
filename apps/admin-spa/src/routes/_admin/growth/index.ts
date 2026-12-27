import { growthOverviewQuery } from '@spa/lib/growth-queries'
import GrowthOverviewRoutePage from '@spa/pages/growth-area/growth-overview-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/growth/')({
  // Read once for the address the page opened on; the range picker fetches its own numbers.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(growthOverviewQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Growth' }] }),
  pendingComponent: Pending,
  component: GrowthOverviewRoutePage,
})
