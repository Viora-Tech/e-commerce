import { catalogPageQuery, catalogQuery } from '@spa/lib/markets-queries'
import CatalogDetailPage from '@spa/pages/markets-area/catalog-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/catalogs/[id]/loading'
import Missing from '@/app/(admin)/not-found'

/** A missing catalog (another store's, or a malformed id) is a 404, not an error page. */
export const Route = createFileRoute('/_admin/markets/catalogs/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const catalog = await context.queryClient.ensureQueryData(catalogQuery(params.id))
      if (!catalog) throw notFound()
      await context.queryClient.ensureQueryData(catalogPageQuery())
      return { title: catalog.name }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title || 'Catalog' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: CatalogDetailPage,
})
