import { locationsQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PurchaseOrderForm from '@/components/purchase-orders/purchase-order-form'

/** New purchase order: the Next page's PurchaseOrderForm with the store's locations. */
export default function PurchaseOrderNewPage() {
  // Hooks
  const { data: locations } = useSuspenseQuery(locationsQuery())

  // Render logic
  return <PurchaseOrderForm po={null} locations={locations} costs={null} aiReading={false} />
}
