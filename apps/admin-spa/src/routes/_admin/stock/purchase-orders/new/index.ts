import { locationsQuery } from '@spa/lib/stock-queries'
import PurchaseOrderNewPage from '@spa/pages/stock-area/purchase-order-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/purchase-orders/new/loading'
import { purchaseOrderFormContent } from '@/data/inventory'

export const Route = createFileRoute('/_admin/stock/purchase-orders/new/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(locationsQuery())),
  head: () => ({ meta: [{ title: purchaseOrderFormContent.newTitle }] }),
  pendingComponent: Pending,
  component: PurchaseOrderNewPage,
})
