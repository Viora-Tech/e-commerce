import { domainsQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import DomainsSettings from '@/components/domains/domains-settings'
import NotFoundPage from '../not-found-page'

/** Settings › Domains: the Next page's DomainsSettings, unchanged. */
export default function DomainsRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(domainsQuery())

  // Early returns
  if (!data.config) return <NotFoundPage />

  // Render logic
  return (
    <DomainsSettings
      domains={data.domains}
      apexRedirectOnly={data.config.apexRedirectOnly}
      targets={data.config.targets}
    />
  )
}
