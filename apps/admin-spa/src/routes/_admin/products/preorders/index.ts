import { preordersOverviewQuery } from '@spa/lib/products-extras-queries'
import PreordersOverviewPage from '@spa/pages/products-area/preorders-overview-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/products/preorders/loading'

export const Route = createFileRoute('/_admin/products/preorders/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(preordersOverviewQuery())),
  head: () => ({ meta: [{ title: 'Pre-orders' }] }),
  pendingComponent: Pending,
  component: PreordersOverviewPage,
})
