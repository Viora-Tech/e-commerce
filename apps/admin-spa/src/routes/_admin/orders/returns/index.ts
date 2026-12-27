import { returnsListQuery } from '@spa/lib/orders-area-queries'
import ReturnsListPage from '@spa/pages/orders-area/returns-list-page'
import { createFileRoute } from '@tanstack/react-router'
import { returnsContent } from '@/data/returns'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/orders/returns/')({
  // Like the Next server page: the first page is read once for the address it opened on.
  loader: ({ context, location }) =>
    context.queryClient.ensureQueryData(returnsListQuery(location.search as SearchParams)),
  shouldReload: false,
  head: () => ({ meta: [{ title: returnsContent.title }] }),
  component: ReturnsListPage,
})
