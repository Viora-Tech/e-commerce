import { orderDetailQuery } from '@spa/lib/orders-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import PageBody from '@/components/layout/page-body'
import OrderView from '@/components/orders/order-view'
import PageState from '@/components/states/page-state'

/** One order: the Next page's OrderView, unchanged, fed by the route loader. */
export default function OrderDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/$id' })
  const { data } = useSuspenseQuery(orderDetailQuery(id))

  // Early returns
  if (!data.order)
    return (
      <PageBody>
        <PageState kind="not-found" />
      </PageBody>
    )

  // Render logic
  return (
    <OrderView
      key={data.order.id}
      order={data.order}
      appCards={data.appCards}
      appActions={data.appActions}
      whatsapp={data.whatsapp}
    />
  )
}
