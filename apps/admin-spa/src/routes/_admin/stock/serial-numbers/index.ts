import { serialsQuery } from '@spa/lib/stock-queries'
import SerialsListPage from '@spa/pages/stock-area/serials-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/serial-numbers/loading'
import { serialsContent } from '@/data/serials'
import type { SearchParams } from '@/lib/list-query'

export const Route = createFileRoute('/_admin/stock/serial-numbers/')({
  // The first page is read once, for the address the list opened on; the list fetches its own
  // rows as tabs and filters change.
  loader: ({ context, location }) =>
    storeGuard(() =>
      context.queryClient.ensureQueryData(serialsQuery(location.search as SearchParams)),
    ),
  shouldReload: false,
  head: () => ({ meta: [{ title: serialsContent.heading }] }),
  pendingComponent: Pending,
  component: SerialsListPage,
})
