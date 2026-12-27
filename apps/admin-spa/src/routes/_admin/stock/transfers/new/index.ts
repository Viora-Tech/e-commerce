import { locationsQuery } from '@spa/lib/stock-queries'
import TransferNewPage from '@spa/pages/stock-area/transfer-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/stock/transfers/new/loading'
import { transferFormContent } from '@/data/inventory'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/stock/transfers/new/')({
  loader: ({ context }) =>
    storeGuard(async () => {
      const locations = await context.queryClient.ensureQueryData(locationsQuery())
      // One location has nowhere to transfer to; the list explains and offers to add one.
      if (locations.length < 2) throw redirect({ href: routes.stock.transfers() })
      return locations
    }),
  head: () => ({ meta: [{ title: transferFormContent.newTitle }] }),
  pendingComponent: Pending,
  component: TransferNewPage,
})
