import { returnDetailQuery } from '@spa/lib/orders-area-queries'
import ReturnDetailPage from '@spa/pages/orders-area/return-detail-page'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/_admin/orders/returns/$id')({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(returnDetailQuery(params.id)),
  head: () => ({ meta: [{ title: 'Return' }] }),
  component: ReturnDetailPage,
})
