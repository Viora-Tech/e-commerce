import { marketDetailQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import MarketPage from '@/components/markets/market-page'
import NotFoundPage from '../not-found-page'

/** One market: the Next page's MarketPage, unchanged. */
export default function MarketDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/markets/$id/' })
  const { data } = useSuspenseQuery(marketDetailQuery(id))

  // Early returns
  if (!data.market) return <NotFoundPage />

  // Render logic
  return (
    <MarketPage
      market={data.market}
      markets={data.markets}
      domains={data.domains}
      catalog={data.catalog}
      catalogs={data.catalogs}
      coverage={data.coverage}
    />
  )
}
