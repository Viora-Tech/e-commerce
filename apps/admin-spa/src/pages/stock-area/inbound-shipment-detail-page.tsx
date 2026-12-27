import { inboundShipmentQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ShipmentForm from '@/components/inbound-shipments/shipment-form'
import NotFoundPage from '../not-found-page'

/** One inbound shipment: the Next page's ShipmentForm, unchanged. */
export default function InboundShipmentDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/stock/inbound-shipments/$id/' })
  const { data } = useSuspenseQuery(inboundShipmentQuery(id))

  // Early returns
  if (!data.shipment || !data.costs) return <NotFoundPage />

  // Render logic
  // Keyed on updatedAt so a refresh after saving remounts the form with fresh values.
  return (
    <ShipmentForm
      key={new Date(data.shipment.updatedAt).toISOString()}
      shipment={data.shipment}
      costs={data.costs}
      aiReading={data.aiReading}
    />
  )
}
