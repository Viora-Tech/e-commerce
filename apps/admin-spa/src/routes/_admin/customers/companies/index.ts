import { companiesQuery } from '@spa/lib/customers-queries'
import CompaniesListPage from '@spa/pages/customers-area/companies-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/companies/loading'

export const Route = createFileRoute('/_admin/customers/companies/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(companiesQuery())),
  head: () => ({ meta: [{ title: 'Companies' }] }),
  pendingComponent: Pending,
  component: CompaniesListPage,
})
