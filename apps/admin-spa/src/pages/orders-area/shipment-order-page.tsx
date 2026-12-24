import { orderWithCardsQuery } from '@spa/lib/orders-area-queries'
import NotFoundPage from '@spa/pages/not-found-page'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams, useSearch } from '@tanstack/react-router'
import ShipmentOrder from '@/components/shipments/shipment-order'

/** One order's shipments (Shipments → an order). */
export default function ShipmentOrderPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/shipments/$id' })
  const { parcel } = useSearch({ from: '/_admin/orders/shipments/$id' })
  const { data } = useSuspenseQuery(orderWithCardsQuery(id))

  // Early returns
  if (!data.order) return <NotFoundPage />

  // Render logic
  return <ShipmentOrder order={data.order} appCards={data.appCards} parcel={parcel} />
}
