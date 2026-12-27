import { orderDetailQuery } from '@spa/lib/orders-queries'
import OrderDetailPage from '@spa/pages/order-detail-page'
import OrderDetailSkeleton from '@spa/pages/order-detail-skeleton'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/_admin/orders/$id/')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(orderDetailQuery(params.id)),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.order ? `Order #${loaderData.order.number}` : 'Order' }],
  }),
  pendingComponent: OrderDetailSkeleton,
  component: OrderDetailPage,
})
