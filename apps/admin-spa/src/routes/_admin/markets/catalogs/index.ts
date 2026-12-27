import { catalogsQuery } from '@spa/lib/markets-queries'
import CatalogsListPage from '@spa/pages/markets-area/catalogs-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/catalogs/loading'

export const Route = createFileRoute('/_admin/markets/catalogs/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(catalogsQuery())),
  head: () => ({ meta: [{ title: 'Catalogs' }] }),
  pendingComponent: Pending,
  component: CatalogsListPage,
})
