import { orderWithCardsQuery } from '@spa/lib/orders-area-queries'
import ShipmentOrderPage from '@spa/pages/orders-area/shipment-order-page'
import { createFileRoute } from '@tanstack/react-router'
import { createShipmentContent } from '@/data/create-shipment'

export const Route = createFileRoute('/_admin/orders/shipments/$id')({
  validateSearch: (s: Record<string, unknown>) => ({
    parcel: typeof s.parcel === 'string' ? s.parcel : undefined,
  }),
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(orderWithCardsQuery(params.id)),
  head: () => ({ meta: [{ title: createShipmentContent.page.title }] }),
  component: ShipmentOrderPage,
})
