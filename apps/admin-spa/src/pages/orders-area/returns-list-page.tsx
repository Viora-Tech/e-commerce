import { returnsListQuery } from '@spa/lib/orders-area-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import ReturnsPage from '@/app/(admin)/orders/returns/returns-page'

/** Returns: the Next page's client component, fed by the loader's first read. */
export default function ReturnsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(returnsListQuery(search))

  // Render logic
  return <ReturnsPage initial={data} />
}
