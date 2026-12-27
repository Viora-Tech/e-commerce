import { contractQuery } from '@spa/lib/customers-queries'
import ContractDetailPage from '@spa/pages/customers-area/contract-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/companies/[id]/contracts/[contractId]/loading'
import Missing from '@/app/(admin)/customers/companies/[id]/contracts/not-found'

export const Route = createFileRoute('/_admin/customers/companies/$id/contracts/$contractId/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const data = await context.queryClient.ensureQueryData(
        contractQuery(params.id, params.contractId),
      )
      if (!data.contract) throw notFound()
      if (data.contract.status === 'draft' && !data.options) throw notFound()
      return data
    }),
  // The contract's name in the browser tab.
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.contract?.name || 'Contract' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: ContractDetailPage,
})
