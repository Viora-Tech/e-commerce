import { purchaseOrderQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import PurchaseOrderForm from '@/components/purchase-orders/purchase-order-form'
import NotFoundPage from '../not-found-page'

/** One purchase order: the Next page's PurchaseOrderForm, unchanged. */
export default function PurchaseOrderDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/stock/purchase-orders/$id/' })
  const { data } = useSuspenseQuery(purchaseOrderQuery(id))

  // Early returns
  if (!data.po || !data.costs) return <NotFoundPage />

  // Render logic
  // Keyed on updatedAt so a refresh after ordering or receiving remounts the form with fresh state.
  return (
    <PurchaseOrderForm
      key={new Date(data.po.updatedAt).toISOString()}
      po={data.po}
      locations={data.locations}
      costs={data.costs}
      aiReading={data.aiReading}
    />
  )
}
