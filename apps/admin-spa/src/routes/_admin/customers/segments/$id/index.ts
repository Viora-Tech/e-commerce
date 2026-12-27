import { segmentQuery } from '@spa/lib/customers-queries'
import SegmentDetailPage from '@spa/pages/customers-area/segment-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/segments/[id]/loading'
import Missing from '@/app/(admin)/customers/segments/[id]/not-found'

export const Route = createFileRoute('/_admin/customers/segments/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const segment = await context.queryClient.ensureQueryData(segmentQuery(params.id))
      if (!segment) throw notFound()
      return segment
    }),
  head: () => ({ meta: [{ title: 'Segment' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: SegmentDetailPage,
})
