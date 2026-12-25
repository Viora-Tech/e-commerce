import { collectionsListQuery } from '@spa/lib/products-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import CollectionsPage from '@/app/(admin)/products/collections/collections-page'

/** Collections: the Next page's client component, unchanged, fed by the route loader. */
export default function CollectionsListPage() {
  // Hooks
  const { data } = useSuspenseQuery(collectionsListQuery())

  // Render logic
  return <CollectionsPage initial={data} />
}
