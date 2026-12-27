import { orderWithCardsQuery } from '@spa/lib/orders-area-queries'
import OrderEditRoutePage from '@spa/pages/orders-area/order-edit-route-page'
import { createFileRoute } from '@tanstack/react-router'
import { orderEditContent } from '@/data/order-edit'

export const Route = createFileRoute('/_admin/orders/$id/edit')({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(orderWithCardsQuery(params.id)),
  head: () => ({ meta: [{ title: orderEditContent.action }] }),
  component: OrderEditRoutePage,
})
