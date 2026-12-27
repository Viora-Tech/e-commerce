import { serialQuery } from '@spa/lib/stock-queries'
import SerialDetailPage from '@spa/pages/stock-area/serial-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/stock/serial-numbers/[id]/loading'
import { serialsContent } from '@/data/serials'

export const Route = createFileRoute('/_admin/stock/serial-numbers/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(serialQuery(params.id))
      if (!data.unit) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: serialsContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: SerialDetailPage,
})
