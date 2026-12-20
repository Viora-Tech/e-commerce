import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import CompaniesPage from '@/components/companies/companies-page'
import { appRouter, call, serverContext } from '@/lib/api'
import { routes } from '@/lib/routes'
import { orNoStore } from '@/lib/store-guard'

export const metadata: Metadata = { title: 'Companies' }

export default async function Page() {
  const context = await serverContext()
  const companies = await call(appRouter.companies.list, undefined, { context }).catch(
    orNoStore(undefined),
  )
  if (companies === undefined) redirect(routes.selectStore())
  const contracts = await call(appRouter.companyContracts.settings, undefined, { context })

  return <CompaniesPage companies={companies} contractsOn={contracts.enabled} />
}
