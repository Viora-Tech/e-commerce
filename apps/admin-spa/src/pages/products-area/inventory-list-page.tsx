import { inventoryQuery } from '@spa/lib/products-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import InventoryPage from '@/app/(admin)/stock/inventory/inventory-page'

/** Inventory: the Next page's client component, unchanged, fed by the loader's first read. */
export default function InventoryListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(inventoryQuery(search))

  // Render logic
  return <InventoryPage initial={data} />
}
