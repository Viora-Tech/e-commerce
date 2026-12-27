import { contractOptionsQuery } from '@spa/lib/customers-queries'
import ContractNewPage from '@spa/pages/customers-area/contract-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/companies/[id]/contracts/new/loading'
import Missing from '@/app/(admin)/customers/companies/[id]/contracts/not-found'
import { contractFormContent } from '@/data/contracts'

/** Not found while the store does not use contracts. */
export const Route = createFileRoute('/_admin/customers/companies/$id/contracts/new/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const options = await context.queryClient.ensureQueryData(contractOptionsQuery(params.id))
      if (!options) throw notFound()
      return options
    }),
  head: () => ({ meta: [{ title: contractFormContent.title }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: ContractNewPage,
})
