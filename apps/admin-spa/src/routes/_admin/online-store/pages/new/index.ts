import { pageFormQuery } from '@spa/lib/online-store-queries'
import PageNewPage from '@spa/pages/online-store-area/page-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/pages/loading'

export const Route = createFileRoute('/_admin/online-store/pages/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(pageFormQuery(null))),
  head: () => ({ meta: [{ title: 'Add page' }] }),
  pendingComponent: Pending,
  component: PageNewPage,
})
