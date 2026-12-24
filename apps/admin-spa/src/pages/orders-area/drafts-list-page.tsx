import { draftsListQuery } from '@spa/lib/orders-area-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import DraftsPage from '@/app/(admin)/orders/drafts/drafts-page'

/** Drafts: the Next page's client component, fed by the loader's first read. */
export default function DraftsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(draftsListQuery(search))

  // Render logic
  return <DraftsPage initial={data} />
}
