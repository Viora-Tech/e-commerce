import { marketsHomeQuery } from '@spa/lib/markets-queries'
import MarketNewPage from '@spa/pages/markets-area/market-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/new/loading'

export const Route = createFileRoute('/_admin/markets/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(marketsHomeQuery())),
  head: () => ({ meta: [{ title: 'New market' }] }),
  pendingComponent: Pending,
  component: MarketNewPage,
})
