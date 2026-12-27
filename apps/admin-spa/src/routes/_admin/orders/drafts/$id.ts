import { draftDetailQuery } from '@spa/lib/orders-area-queries'
import DraftDetailPage from '@spa/pages/orders-area/draft-detail-page'
import { createFileRoute } from '@tanstack/react-router'
import { draftsContent } from '@/data/drafts'

export const Route = createFileRoute('/_admin/orders/drafts/$id')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(draftDetailQuery(params.id)),
  head: () => ({ meta: [{ title: draftsContent.title }] }),
  component: DraftDetailPage,
})
