import { suppliersQuery } from '@spa/lib/stock-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import SuppliersPage from '@/app/(admin)/stock/suppliers/suppliers-page'

/** Suppliers: the Next page's client component, unchanged, fed by the loader's first read. */
export default function SuppliersListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(suppliersQuery(search))

  // Render logic
  return <SuppliersPage initial={data} />
}
