import { serialsQuery } from '@spa/lib/stock-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import SerialsPage from '@/app/(admin)/stock/serial-numbers/serials-page'

/** Serial numbers: the Next page's client component, unchanged, fed by the loader's first read. */
export default function SerialsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(serialsQuery(search))

  // Render logic
  return <SerialsPage initial={data} />
}
