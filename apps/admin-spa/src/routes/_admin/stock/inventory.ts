import { inventoryQuery } from '@spa/lib/products-queries'
import InventoryListPage from '@spa/pages/products-area/inventory-list-page'
import { createFileRoute } from '@tanstack/react-router'
import InventorySkeleton from '@/app/(admin)/stock/inventory/inventory-skeleton'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/stock/inventory')({
  loader: ({ context, location }) =>
    context.queryClient.ensureQueryData(inventoryQuery(location.search as SearchParams)),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Inventory' }] }),
  pendingComponent: InventorySkeleton,
  component: InventoryListPage,
})
