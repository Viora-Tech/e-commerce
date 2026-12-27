import { marketsHomeQuery } from '@spa/lib/markets-queries'
import MarketsListPage from '@spa/pages/markets-area/markets-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/loading'

export const Route = createFileRoute('/_admin/markets/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(marketsHomeQuery())),
  head: () => ({ meta: [{ title: 'Markets' }] }),
  pendingComponent: Pending,
  component: MarketsListPage,
})
