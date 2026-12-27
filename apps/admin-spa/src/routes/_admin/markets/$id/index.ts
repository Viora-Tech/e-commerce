import { isMarketId, marketDetailQuery } from '@spa/lib/markets-queries'
import MarketDetailPage from '@spa/pages/markets-area/market-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/[id]/loading'
import Missing from '@/app/(admin)/not-found'

/** One market's page; another store's or a malformed id is a 404. */
export const Route = createFileRoute('/_admin/markets/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      if (!isMarketId(params.id)) throw notFound()
      const data = await context.queryClient.ensureQueryData(marketDetailQuery(params.id))
      if (!data.market) throw notFound()
      return { title: data.market.name }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title ?? 'Markets' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: MarketDetailPage,
})
