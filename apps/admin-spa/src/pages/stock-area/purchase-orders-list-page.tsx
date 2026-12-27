import { purchaseOrdersQuery } from '@spa/lib/stock-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import PurchaseOrdersPage from '@/app/(admin)/stock/purchase-orders/purchase-orders-page'

/** Purchase orders: the Next page's client component, unchanged, fed by the loader's first read. */
export default function PurchaseOrdersListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(purchaseOrdersQuery(search))

  // Render logic
  return <PurchaseOrdersPage initial={data} />
}
