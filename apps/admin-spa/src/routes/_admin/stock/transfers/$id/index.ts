import { transferQuery } from '@spa/lib/stock-queries'
import TransferDetailPage from '@spa/pages/stock-area/transfer-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/stock/transfers/[id]/loading'
import { transfersContent } from '@/data/inventory'

export const Route = createFileRoute('/_admin/stock/transfers/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(transferQuery(params.id))
      if (!data.transfer) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: transfersContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: TransferDetailPage,
})
