import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import ContractForm from '@/components/contracts/contract-form'
import { contractFormContent } from '@/data/contracts'
import { appRouter, call, serverContext } from '@/lib/api'
import { routes } from '@/lib/routes'
import { orNoStoreOrMissing } from '@/lib/store-guard'

export const metadata: Metadata = { title: contractFormContent.title }

type Params = { params: Promise<{ id: string }> }

/** Customers › Companies › New contract; not found while the store does not use contracts. */
export default async function NewContractPage({ params }: Params) {
  const { id } = await params
  const options = await call(
    appRouter.companyContracts.options,
    { companyId: id },
    { context: await serverContext() },
  ).catch(orNoStoreOrMissing(undefined))
  if (options === undefined) redirect(routes.selectStore())
  if (!options) notFound()
  return <ContractForm options={options} />
}
