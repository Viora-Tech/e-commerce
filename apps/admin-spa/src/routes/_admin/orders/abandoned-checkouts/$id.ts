import { abandonedDetailQuery } from '@spa/lib/orders-area-queries'
import AbandonedDetailPage from '@spa/pages/orders-area/abandoned-detail-page'
import { createFileRoute } from '@tanstack/react-router'
import { abandonedDetailContent } from '@/data/abandoned-detail'

export const Route = createFileRoute('/_admin/orders/abandoned-checkouts/$id')({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(abandonedDetailQuery(params.id)),
  head: () => ({ meta: [{ title: abandonedDetailContent.title }] }),
  component: AbandonedDetailPage,
})
