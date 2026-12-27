import { suppliersQuery } from '@spa/lib/stock-queries'
import SuppliersListPage from '@spa/pages/stock-area/suppliers-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/suppliers/loading'
import { suppliersContent } from '@/data/purchasing'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/stock/suppliers/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(suppliersQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: suppliersContent.heading }] }),
  pendingComponent: Pending,
  component: SuppliersListPage,
})
