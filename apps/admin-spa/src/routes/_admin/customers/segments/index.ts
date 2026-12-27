import { segmentsQuery } from '@spa/lib/customers-queries'
import SegmentsListPage from '@spa/pages/customers-area/segments-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/segments/loading'

export const Route = createFileRoute('/_admin/customers/segments/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(segmentsQuery())),
  head: () => ({ meta: [{ title: 'Segments' }] }),
  pendingComponent: Pending,
  component: SegmentsListPage,
})
