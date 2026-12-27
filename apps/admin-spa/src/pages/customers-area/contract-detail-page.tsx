import { contractQuery } from '@spa/lib/customers-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import ContractForm from '@/components/contracts/contract-form'
import ContractView from '@/components/contracts/contract-view'
import NotFoundPage from '../not-found-page'

/** A draft opens in the form it was written in; a sent or signed contract shows its frozen copy. */
export default function ContractDetailPage() {
  // Hooks
  const { id, contractId } = useParams({
    from: '/_admin/customers/companies/$id/contracts/$contractId/',
  })
  const { data } = useSuspenseQuery(contractQuery(id, contractId))

  // Early returns
  if (!data.contract) return <NotFoundPage />
  if (data.contract.status !== 'draft') return <ContractView contract={data.contract} />
  if (!data.options) return <NotFoundPage />

  // Render logic
  return <ContractForm key={data.contract.id} options={data.options} contract={data.contract} />
}
