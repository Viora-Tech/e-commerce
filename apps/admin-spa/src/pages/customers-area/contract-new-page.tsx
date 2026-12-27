import { contractOptionsQuery } from '@spa/lib/customers-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ContractForm from '@/components/contracts/contract-form'
import NotFoundPage from '../not-found-page'

/** Customers › Companies › New contract: the Next page's ContractForm, unchanged. */
export default function ContractNewPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/customers/companies/$id/contracts/new/' })
  const { data: options } = useSuspenseQuery(contractOptionsQuery(id))

  // Early returns
  if (!options) return <NotFoundPage />

  // Render logic
  return <ContractForm options={options} />
}
