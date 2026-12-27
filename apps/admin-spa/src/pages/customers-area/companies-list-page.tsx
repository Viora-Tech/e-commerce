import { companiesQuery } from '@spa/lib/customers-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import CompaniesPage from '@/components/companies/companies-page'

/** Customers › Companies: the Next page's CompaniesPage, unchanged. */
export default function CompaniesListPage() {
  // Hooks
  const { data } = useSuspenseQuery(companiesQuery())

  // Render logic
  return <CompaniesPage companies={data.companies} contractsOn={data.contractsOn} />
}
