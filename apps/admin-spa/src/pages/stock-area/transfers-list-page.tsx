import { transfersQuery } from '@spa/lib/stock-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import TransfersPage from '@/app/(admin)/stock/transfers/transfers-page'

/** Transfers: the Next page's client component, unchanged, fed by the loader's first read. */
export default function TransfersListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(transfersQuery(search))

  // Render logic
  return <TransfersPage initial={data} />
}
