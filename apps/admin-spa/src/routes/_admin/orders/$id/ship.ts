import ShipOrderPage from '@spa/pages/orders-area/ship-order-page'
import { createFileRoute } from '@tanstack/react-router'
import { createShipmentContent } from '@/data/create-shipment'

export const Route = createFileRoute('/_admin/orders/$id/ship')({
  validateSearch: (s: Record<string, unknown>) => ({
    courier: typeof s.courier === 'string' ? s.courier : undefined,
    parcel: typeof s.parcel === 'string' ? s.parcel : undefined,
  }),
  head: () => ({ meta: [{ title: createShipmentContent.page.title }] }),
  component: ShipOrderPage,
})
