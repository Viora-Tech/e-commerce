import { companyQuery } from '@spa/lib/customers-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CompanyView from '@/components/companies/company-view'
import NotFoundPage from '../not-found-page'

/** One company: the Next page's CompanyView, unchanged. */
export default function CompanyDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/customers/companies/$id/' })
  const { data } = useSuspenseQuery(companyQuery(id))

  // Early returns
  if (!data.company) return <NotFoundPage />

  // Render logic
  return <CompanyView key={data.company.id} company={data.company} contracts={data.contracts} />
}
