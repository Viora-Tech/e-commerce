import { discountsListQuery } from '@spa/lib/discounts-queries'
import DiscountsListPage from '@spa/pages/discounts-area/discounts-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/discounts/loading'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/discounts/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(discountsListQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: 'Discounts' }] }),
  pendingComponent: Pending,
  component: DiscountsListPage,
})
