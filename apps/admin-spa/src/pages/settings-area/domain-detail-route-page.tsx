import { domainsQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import DomainDetail from '@/components/domains/domain-detail'
import NotFoundPage from '../not-found-page'

/** One domain: the Next page's DomainDetail, unchanged. */
export default function DomainDetailRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/domains/$id/' })
  const { data } = useSuspenseQuery(domainsQuery())

  // Helpers
  const domain = data.domains.find((d) => d.id === id)
  const primary = data.domains.find((d) => d.isPrimary)

  // Early returns
  if (!domain) return <NotFoundPage />

  // Render logic
  return (
    <DomainDetail key={domain.id} initial={domain} primaryHostname={primary?.hostname ?? null} />
  )
}
