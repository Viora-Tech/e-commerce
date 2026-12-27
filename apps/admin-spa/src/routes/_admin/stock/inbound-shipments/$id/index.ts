import { inboundShipmentQuery } from '@spa/lib/stock-queries'
import InboundShipmentDetailPage from '@spa/pages/stock-area/inbound-shipment-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/stock/inbound-shipments/[id]/loading'
import { inboundShipmentsContent } from '@/data/purchasing'

export const Route = createFileRoute('/_admin/stock/inbound-shipments/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(inboundShipmentQuery(params.id))
      if (!data.shipment) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: inboundShipmentsContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboundShipmentDetailPage,
})
