import { purchaseOrdersQuery } from '@spa/lib/stock-queries'
import PurchaseOrdersListPage from '@spa/pages/stock-area/purchase-orders-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/purchase-orders/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/stock/purchase-orders/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(purchaseOrdersQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Purchase orders' }] }),
  pendingComponent: Pending,
  component: PurchaseOrdersListPage,
})
