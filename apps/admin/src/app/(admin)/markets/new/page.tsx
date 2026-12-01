import type { Metadata } from 'next'
import NewMarketPage from '@/components/markets/new-market-page'
import { serverContext } from '@/lib/api'
import { loadMarketsHome } from '../load'

export const metadata: Metadata = { title: 'New market' }

type PageProps = { searchParams: Promise<{ country?: string; name?: string }> }

export default async function Page({ searchParams }: PageProps) {
  const { country, name } = await searchParams
  const { markets, domains, catalogs, defaults } = await loadMarketsHome(await serverContext())
  // A suggested market from the list ("Create United States Market"): one ISO country.
  const start =
    country && /^[A-Z]{2}$/.test(country)
      ? { country, name: (name ?? country).slice(0, 80) }
      : undefined
  return (
    <NewMarketPage
      markets={markets}
      domains={domains}
      catalogs={catalogs}
      defaults={defaults}
      start={start}
    />
  )
}
