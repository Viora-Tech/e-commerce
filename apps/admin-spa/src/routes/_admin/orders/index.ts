import { ordersListQuery } from '@spa/lib/orders-queries'
import OrdersListPage from '@spa/pages/orders-list-page'
import { createFileRoute } from '@tanstack/react-router'
import OrdersListSkeleton from '@/components/orders/orders-list-skeleton'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/orders/')({
  // Like the Next server page: the first page is read once, for the address the list opened
  // on. After that the list fetches its own rows as tabs and filters change (nuqs, shallow).
  loader: ({ context, location }) =>
    context.queryClient.ensureQueryData(ordersListQuery(location.search as SearchParams)),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Orders' }] }),
  pendingComponent: OrdersListSkeleton,
  component: OrdersListPage,
})
