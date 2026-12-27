import { supplierQuery } from '@spa/lib/stock-queries'
import SupplierDetailPage from '@spa/pages/stock-area/supplier-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/stock/suppliers/[id]/loading'
import { suppliersContent } from '@/data/purchasing'

export const Route = createFileRoute('/_admin/stock/suppliers/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(supplierQuery(params.id))
      if (!data) throw notFound()
      return data
    }),
  head: () => ({ meta: [{ title: suppliersContent.heading }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: SupplierDetailPage,
})
