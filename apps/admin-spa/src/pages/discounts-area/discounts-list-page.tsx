import { discountsListQuery } from '@spa/lib/discounts-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import DiscountsPage from '@/app/(admin)/discounts/discounts-page'

/** Discounts: the Next page's client component, unchanged, fed by the loader's first read. */
export default function DiscountsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(discountsListQuery(search))

  // Render logic
  return <DiscountsPage initial={data} />
}
