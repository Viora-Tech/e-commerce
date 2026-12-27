import { catalogsQuery } from '@spa/lib/markets-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import CatalogsList from '@/components/catalogs/catalogs-list'

/** Catalogs: the Next page's CatalogsList, unchanged. */
export default function CatalogsListPage() {
  // Hooks
  const { data } = useSuspenseQuery(catalogsQuery())

  // Render logic
  return <CatalogsList catalogs={data.catalogs} rolloutCatalogIds={data.rolloutCatalogIds} />
}
