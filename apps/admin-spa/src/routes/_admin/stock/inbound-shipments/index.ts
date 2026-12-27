import { inboundShipmentsQuery } from '@spa/lib/stock-queries'
import InboundShipmentsListPage from '@spa/pages/stock-area/inbound-shipments-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/inbound-shipments/loading'
import { inboundShipmentsContent } from '@/data/purchasing'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/stock/inbound-shipments/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(inboundShipmentsQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: inboundShipmentsContent.heading }] }),
  pendingComponent: Pending,
  component: InboundShipmentsListPage,
})
