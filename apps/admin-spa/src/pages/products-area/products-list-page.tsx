import { productsListQuery } from '@spa/lib/products-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import ProductsPage from '@/app/(admin)/products/products-page'

/** Products: the Next page's client component, unchanged, fed by the loader's first read. */
export default function ProductsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(productsListQuery(search))

  // Render logic
  return <ProductsPage initial={data} />
}
