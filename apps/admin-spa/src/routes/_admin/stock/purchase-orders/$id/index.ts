import { purchaseOrderQuery } from '@spa/lib/stock-queries'
import PurchaseOrderDetailPage from '@spa/pages/stock-area/purchase-order-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/stock/purchase-orders/[id]/loading'
import { purchaseOrdersContent } from '@/data/inventory'

export const Route = createFileRoute('/_admin/stock/purchase-orders/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(purchaseOrderQuery(params.id))
      if (!data.po) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: purchaseOrdersContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: PurchaseOrderDetailPage,
})
