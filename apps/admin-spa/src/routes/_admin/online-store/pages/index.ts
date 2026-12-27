import { pagesListQuery } from '@spa/lib/online-store-queries'
import PagesListRoutePage from '@spa/pages/online-store-area/pages-list-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/pages/loading'

export const Route = createFileRoute('/_admin/online-store/pages/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(pagesListQuery())),
  head: () => ({ meta: [{ title: 'Pages' }] }),
  pendingComponent: Pending,
  component: PagesListRoutePage,
})
