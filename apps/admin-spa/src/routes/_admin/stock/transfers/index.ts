import { transfersQuery } from '@spa/lib/stock-queries'
import TransfersListPage from '@spa/pages/stock-area/transfers-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/transfers/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/stock/transfers/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(transfersQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Transfers' }] }),
  pendingComponent: Pending,
  component: TransfersListPage,
})
