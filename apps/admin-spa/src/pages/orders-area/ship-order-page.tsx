import { useParams, useSearch } from '@tanstack/react-router'
import CreateShipmentPage from '@/components/shipments/create-shipment/create-shipment-page'

/** Orders › #1042 › Create shipment; `?courier=` starts on that courier. */
export default function ShipOrderPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/$id/ship' })
  const { courier, parcel } = useSearch({ from: '/_admin/orders/$id/ship' })

  // Render logic
  return <CreateShipmentPage orderId={id} courier={courier} parcel={parcel} />
}
