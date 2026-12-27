import SegmentNewPage from '@spa/pages/customers-area/segment-new-page'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/segments/new/loading'

export const Route = createFileRoute('/_admin/customers/segments/new/')({
  head: () => ({ meta: [{ title: 'New segment' }] }),
  pendingComponent: Pending,
  component: SegmentNewPage,
})
