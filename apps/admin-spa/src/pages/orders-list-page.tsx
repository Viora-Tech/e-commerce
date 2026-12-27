import { ordersListQuery } from '@spa/lib/orders-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import OrdersPage from '@/app/(admin)/orders/orders-page'

/**
 * The Orders list: the Next page's client component, unchanged, fed by the route loader's
 * first read. Later tab and filter changes are fetched by the list itself, and a refresh
 * re-reads this first page's counts and summary.
 */
export default function OrdersListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(ordersListQuery(search))

  // Render logic
  return <OrdersPage initial={data} />
}
