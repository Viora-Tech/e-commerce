import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import CompanyView from '@/components/companies/company-view'
import { appRouter, call, serverContext } from '@/lib/api'
import { routes } from '@/lib/routes'
import { orNoStoreOrMissing } from '@/lib/store-guard'

/** One read of the company per server render: the tab title and the page share it. */
const loadCompany = cache(async (id: string) =>
  call(appRouter.companies.get, { id }, { context: await serverContext() }),
)

type Params = { params: Promise<{ id: string }> }

/** The company's name in the browser tab. */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params
  const company = await loadCompany(id).catch(() => null)
  return { title: company?.name || 'Company' }
}

export default async function CompanyPage({ params }: Params) {
  const { id } = await params
  const company = await loadCompany(id).catch(orNoStoreOrMissing(undefined))
  if (company === undefined) redirect(routes.selectStore())
  if (!company) notFound()
  // Null while the store does not use contracts: the page then shows nothing about them.
  const contracts = await call(
    appRouter.companyContracts.overview,
    { companyId: id },
    { context: await serverContext() },
  )
  return <CompanyView company={company} contracts={contracts} />
}
