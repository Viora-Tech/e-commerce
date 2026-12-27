import { catalogPageQuery, catalogQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CatalogForm from '@/components/catalogs/catalog-form'
import NotFoundPage from '../not-found-page'

/** One catalog: the Next page's CatalogForm, unchanged. */
export default function CatalogDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/markets/catalogs/$id/' })
  const { data: catalog } = useSuspenseQuery(catalogQuery(id))
  const { data } = useSuspenseQuery(catalogPageQuery())

  // Early returns
  if (!catalog) return <NotFoundPage />

  // Render logic
  return (
    <CatalogForm
      key={`${catalog.id}-${catalog.markets.length}-${catalog.prices.length}`}
      catalog={catalog}
      markets={data.markets}
      catalogs={data.catalogs}
    />
  )
}
