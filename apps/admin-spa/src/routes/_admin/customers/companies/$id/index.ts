import { companyQuery } from '@spa/lib/customers-queries'
import CompanyDetailPage from '@spa/pages/customers-area/company-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/companies/[id]/loading'
import Missing from '@/app/(admin)/customers/companies/[id]/not-found'

export const Route = createFileRoute('/_admin/customers/companies/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(companyQuery(params.id))
      if (!data.company) throw notFound()
      return data
    }),
  // The company's name in the browser tab.
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.company?.name || 'Company' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: CompanyDetailPage,
})
