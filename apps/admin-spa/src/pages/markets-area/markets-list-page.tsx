import { marketsHomeQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import MarketsList from '@/components/markets/markets-list'

/** Markets: the Next page's MarketsList, unchanged. */
export default function MarketsListPage() {
  // Hooks
  const { data } = useSuspenseQuery(marketsHomeQuery())

  // Render logic
  return (
    <MarketsList
      markets={data.markets}
      domains={data.domains}
      catalogs={data.catalogs}
      defaults={data.defaults}
      suggestMarket={data.suggestMarket}
      unshipped={data.unshipped}
      suggested={data.suggested}
    />
  )
}
