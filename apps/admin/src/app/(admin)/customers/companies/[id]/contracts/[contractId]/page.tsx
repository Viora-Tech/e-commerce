import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import ContractForm from '@/components/contracts/contract-form'
import ContractView from '@/components/contracts/contract-view'
import { appRouter, call, serverContext } from '@/lib/api'
import { routes } from '@/lib/routes'
import { orNoStoreOrMissing } from '@/lib/store-guard'

/** One read of the contract per server render: the tab title and the page share it. */
const loadContract = cache(async (id: string) =>
  call(appRouter.companyContracts.get, { id }, { context: await serverContext() }),
)

type Params = { params: Promise<{ id: string; contractId: string }> }

/** The contract's name in the browser tab. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { contractId } = await params
  const contract = await loadContract(contractId).catch(() => null)
  return { title: contract?.name || 'Contract' }
}

/** A draft opens in the form it was written in; a sent or signed contract shows its frozen copy. */
export default async function ContractPage({ params }: Params) {
  const { id, contractId } = await params
  const contract = await loadContract(contractId).catch(orNoStoreOrMissing(undefined))
  if (contract === undefined) redirect(routes.selectStore())
  if (!contract || contract.companyId !== id) notFound()
  if (contract.status !== 'draft') return <ContractView contract={contract} />
  const options = await call(
    appRouter.companyContracts.options,
    { companyId: id },
    { context: await serverContext() },
  )
  if (!options) notFound()
  return <ContractForm key={contract.id} options={options} contract={contract} />
}
