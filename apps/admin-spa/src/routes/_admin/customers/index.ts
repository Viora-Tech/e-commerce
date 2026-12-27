import { customersListQuery } from '@spa/lib/customers-queries'
import CustomersListPage from '@spa/pages/customers-area/customers-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/customers/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(customersListQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Customers' }] }),
  pendingComponent: Pending,
  component: CustomersListPage,
})
