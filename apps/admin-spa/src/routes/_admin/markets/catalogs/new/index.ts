import { catalogPageQuery } from '@spa/lib/markets-queries'
import CatalogNewPage from '@spa/pages/markets-area/catalog-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/catalogs/new/loading'

export const Route = createFileRoute('/_admin/markets/catalogs/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(catalogPageQuery())),
  head: () => ({ meta: [{ title: 'New catalog' }] }),
  pendingComponent: Pending,
  component: CatalogNewPage,
})
