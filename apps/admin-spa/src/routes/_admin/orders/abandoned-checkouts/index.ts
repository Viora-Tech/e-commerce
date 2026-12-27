import { abandonedListQuery } from '@spa/lib/orders-area-queries'
import AbandonedListPage from '@spa/pages/orders-area/abandoned-list-page'
import { createFileRoute } from '@tanstack/react-router'
import { abandonedContent } from '@/data/drafts'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/orders/abandoned-checkouts/')({
  // Like the Next server page: the first page is read once for the address it opened on.
  loader: ({ context, location }) =>
    context.queryClient.ensureQueryData(abandonedListQuery(location.search as SearchParams)),
  shouldReload: false,
  head: () => ({ meta: [{ title: abandonedContent.title }] }),
  component: AbandonedListPage,
})
