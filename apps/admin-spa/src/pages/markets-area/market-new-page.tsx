import { marketsHomeQuery } from '@spa/lib/markets-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import NewMarketPage from '@/components/markets/new-market-page'

/** New market; `?country=US&name=…` (a suggested market from the list) starts it on that country. */
export default function MarketNewPage() {
  // Hooks
  const { country, name } = useOpenedSearch()
  const { data } = useSuspenseQuery(marketsHomeQuery())

  // Helpers
  const start =
    typeof country === 'string' && /^[A-Z]{2}$/.test(country)
      ? { country, name: (typeof name === 'string' ? name : country).slice(0, 80) }
      : undefined

  // Render logic
  return (
    <NewMarketPage
      markets={data.markets}
      domains={data.domains}
      catalogs={data.catalogs}
      defaults={data.defaults}
      start={start}
    />
  )
}
