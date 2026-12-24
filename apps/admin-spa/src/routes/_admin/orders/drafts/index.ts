import { draftsListQuery } from '@spa/lib/orders-area-queries'
import DraftsListPage from '@spa/pages/orders-area/drafts-list-page'
import { createFileRoute } from '@tanstack/react-router'
import { draftsContent } from '@/data/drafts'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/orders/drafts/')({
  // Like the Next server page: the first page is read once for the address it opened on.
  loader: ({ context, location }) =>
    context.queryClient.ensureQueryData(draftsListQuery(location.search as SearchParams)),
  shouldReload: false,
  head: () => ({ meta: [{ title: draftsContent.title }] }),
  component: DraftsListPage,
})
