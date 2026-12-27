import { orderWithCardsQuery } from '@spa/lib/orders-area-queries'
import NotFoundPage from '@spa/pages/not-found-page'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import OrderEditPage from '@/components/orders/edit/order-edit-page'

/** Edit an order's items. */
export default function OrderEditRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/$id/edit' })
  const { data } = useSuspenseQuery(orderWithCardsQuery(id))

  // Early returns
  if (!data.order) return <NotFoundPage />

  // Render logic
  return <OrderEditPage order={data.order} />
}
