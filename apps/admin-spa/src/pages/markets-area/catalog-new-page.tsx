import { catalogPageQuery } from '@spa/lib/markets-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import CatalogForm from '@/components/catalogs/catalog-form'

/** New catalog; `?market=<id>` (a market page's Catalogs ⊕) starts it on that market. */
export default function CatalogNewPage() {
  // Hooks
  const { market } = useOpenedSearch()
  const { data } = useSuspenseQuery(catalogPageQuery())

  // Render logic
  return (
    <CatalogForm
      catalog={null}
      markets={data.markets}
      catalogs={data.catalogs}
      startMarketId={data.markets.find((m) => m.id === market)?.id}
    />
  )
}
