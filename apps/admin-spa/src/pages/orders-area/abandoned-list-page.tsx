import { abandonedListQuery } from '@spa/lib/orders-area-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import AbandonedPage from '@/app/(admin)/orders/abandoned-checkouts/abandoned-page'

/** Abandoned checkouts: the Next page's client component, fed by the loader's first read. */
export default function AbandonedListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(abandonedListQuery(search))

  // Render logic
  return <AbandonedPage initial={data} />
}
