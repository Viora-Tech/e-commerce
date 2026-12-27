import { attributionQuery } from '@spa/lib/growth-queries'
import AttributionRoutePage from '@spa/pages/growth-area/attribution-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/growth/attribution/')({
  // Read once for the address the page opened on; the filters fetch their own numbers.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(attributionQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Attribution' }] }),
  pendingComponent: Pending,
  component: AttributionRoutePage,
})
