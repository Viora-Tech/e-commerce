import { customerDetailQuery } from '@spa/lib/customers-queries'
import CustomerDetailPage from '@spa/pages/customers-area/customer-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/[id]/loading'
import Missing from '@/app/(admin)/customers/[id]/not-found'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/customers/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(customerDetailQuery(params.id))
      if (!data.customer) throw notFound()
      // A record merged into another customer opens that customer (old links, timelines).
      if (data.customer.mergedIntoId)
        throw redirect({ href: routes.customers.detail(data.customer.mergedIntoId) })
      return data
    }),
  // The customer's name in the browser tab, not "Admin".
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.customer?.name || loaderData?.customer?.email || 'Customer' }],
  }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: CustomerDetailPage,
})
